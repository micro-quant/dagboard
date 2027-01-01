// The site's build into a folder that holds the app's build, as the app's release does,
// with the app at another URL: only the landing page, the docs, the legal pages, the gallery and the press kit, beside
// the app's files, with their own in site/ and the press kit's logos in press/, the gallery's cards,
// the docs' menu, the legal pages, from the shared list, and their Termly frames, the Your data page,
// the press kit's facts, logos and contact,
// the links, the app on
// the pages' origin, what the pages load, the placeholders, and the sitemap and robots.txt. Then a release build, and a build that
// counts page views, whose pages load the site's analytics script.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legalDocuments } from '@microquant/contracts/legal';
import { mixedSamples, SAMPLES } from '@microquant/samples';
import { previewName } from '@microquant/samples/pack';
import { build, createLogger } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEBSITE_PATH } from '../../client/app/src/home-path.ts';
import { siteConfig } from '../vite.config.ts';
import { siteHeaders } from '../vite/headers.ts';
import { RETURNING_SCRIPT } from '../vite/landing.ts';
import {
  ABOUT, brokenLinks, COMMUNITY, DOCS, FOOTER, IN_APP_ASSETS, IN_APP_FILES, isSitePath, LANDING_FILE, LEGAL, NAV, PRIVACY_EMAIL, sampleData, sampleLanguage, TERMLY, YOUR_DATA,
} from '../vite/pages.ts';
import { PRESS, PRESS_FOLDER, PRESS_LOGOS, PRESS_PAGE } from '../vite/press.ts';

const APP = 'https://app.example.test/';

let out: string;
/** The build's files, by their path in it. */
let files: Record<string, Buffer>;
/** The build's text files: its pages and stylesheet, and the app's. */
let texts: Record<string, string>;
let warnings: string[];

/** The text of an HTML fragment, with its tags dropped and its entities read. */
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

/** WCAG's contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** Every file under `dir`, by its path there. */
function read(dir: string): Record<string, Buffer> {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8', withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(dir, path))]));
}

/** The site's pages that have the shared layout: all but the landing page. */
const pages = () => Object.entries(texts).filter(([path]) => path.endsWith('.html') && path !== LANDING_FILE && path !== 'app.html');

/** The Your data page, which has no Termly document. */
const YOUR_DATA_PAGE = `legal/${YOUR_DATA.path}/index.html`;

/** The press kit's page. */
const PRESS_KIT_PAGE = 'press/index.html';

/** The legal document that the page at `path`, such as `legal/privacy/index.html`, shows, if it's a legal page. */
const legal = (path: string) => LEGAL.find((page) => path === `legal/${page.path}/index.html`);

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'site-'));
  // The app's own files, which the build keeps
  mkdirSync(join(out, 'assets'));
  writeFileSync(join(out, 'app.html'), 'the app');
  writeFileSync(join(out, 'assets', 'index-0123abcd.js'), 'the app');
  warnings = [];
  const logger = createLogger('silent');
  logger.warn = (message) => void warnings.push(message);
  await build({ ...siteConfig({ app: APP, outDir: out }), configFile: false, customLogger: logger });
  files = read(out);
  texts = Object.fromEntries(Object.entries(files).filter(([path]) => /\.(html|css)$/.test(path)).map(([path, file]) => [path, file.toString('utf8')]));
});

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('the site', () => {
  it("has only the docs, the legal pages, the gallery and the press kit, as folders with an index.html, beside the app's files, with its own in site/ and the press kit's logos in press/", () => {
    expect(pages().map(([path]) => path).sort()).toEqual(
      ['docs/index.html', ...DOCS.map(({ path }) => `docs/${path}/index.html`), ...LEGAL.map(({ path }) => `legal/${path}/index.html`), YOUR_DATA_PAGE, 'samples/index.html', PRESS_KIT_PAGE].sort(),
    );
    expect(texts['app.html']).toBe('the app');
    expect(texts[LANDING_FILE]).toContain('data-prompt');
    expect(files['assets/index-0123abcd.js']!.toString('utf8')).toBe('the app');
    const own = Object.keys(files).filter((path) => !path.endsWith('.html') && !path.startsWith('assets/'));
    expect(own.map((path) => (path.startsWith(IN_APP_ASSETS) ? path.replace(/-[\w-]{8}\./, '.') : path)).sort())
      .toEqual(
        [
          ...[
            'favicon-dark.ico',
            'favicon-light.ico',
            'geist-latin-wght-normal.woff2',
            'geist-mono-latin-wght-normal.woff2',
            'icon-512.png',
            'index.js',
            'islands.js',
            'landing.css',
            'logo-dark.svg',
            'logo-light.svg',
            'samples.js',
            'site.css',
          ].map((file) => `${IN_APP_ASSETS}${file}`),
          ...PRESS_LOGOS.map(({ name }) => `${PRESS_FOLDER}${name}`),
          ...IN_APP_FILES.filter((file) => file !== '' && file !== LANDING_FILE),
        ].sort(),
      );
    for (const path of Object.keys(files).filter((path) => path !== 'app.html' && !path.startsWith('assets/'))) expect(isSitePath(`/${path}`), path).toBe(true);
  });

  it("has a page for each of the shared list's single-user documents, with its title", () => {
    expect(LEGAL).toEqual(legalDocuments('su'));
    for (const { path, title } of LEGAL) {
      const html = texts[`legal/${path}/index.html`]!;
      expect(html, path).toContain(`<title>${title} · dagboard.ai</title>`);
      expect(html, path).toContain(`<h1>${title}</h1>`);
      expect(html, path).toContain('<iframe class="legal-frame"');
    }
  });

  it("gives every page the header, with the logos, Docs, Samples and Open the app at /~, and the footer with the legal pages, Your data, the press kit and the community's links", () => {
    expect(ABOUT).toEqual([{ href: '/press/', title: 'Press' }]);
    expect(COMMUNITY).toEqual([
      { href: 'https://github.com/micro-quant/dagboard', title: 'GitHub' },
      { href: 'https://discord.gg/JAra84ZFuR', title: 'Discord' },
    ]);
    expect(FOOTER).toEqual([...LEGAL.map(({ path, title }) => ({ href: `/legal/${path}/`, title })), { href: '/legal/your-data/', title: 'Your data' }]);
    expect(NAV).toEqual([{ href: '/docs/', title: 'Docs' }, { href: '/samples/', title: 'Samples' }]);
    for (const [path, html] of pages()) {
      expect(html, path).toMatch(/<header class="site-header">[\s\S]*<main[\s>][\s\S]*<\/main>\s*<footer class="site-footer">/);
      expect(html, path).toContain(`<a class="brand" href="${WEBSITE_PATH}">`);
      expect(html, path).toMatch(new RegExp(`<source srcset="/${IN_APP_ASSETS}logo-dark-[\\w-]+\\.svg" media="\\(prefers-color-scheme: dark\\)">`));
      expect(html, path).toMatch(new RegExp(`<img src="/${IN_APP_ASSETS}logo-light-[\\w-]+\\.svg" alt="dagboard.ai"`));
      const nav = /<nav aria-label="Site">([\s\S]*?)<\/nav>/.exec(html)?.[1];
      expect([...nav!.matchAll(/<a (?:class="([^"]+)" )?href="([^"]+)">([^<]+)<\/a>/g)].map(([, kind, href, title]) => [kind, href, title]), path).toEqual([
        ...NAV.map(({ href, title }) => [undefined, href, title]),
        ['button', '/~', 'Open the app'],
      ]);
      const footer = /<footer class="site-footer">([\s\S]*?)<\/footer>/.exec(html)?.[1];
      expect([...footer!.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, title]) => [href, title]), path)
        .toEqual([...NAV, ...ABOUT, ...FOOTER].map(({ href, title }) => [href, title]));
      // The community's links, in a new tab
      const community = /<nav aria-label="Community">([\s\S]*?)<\/nav>/.exec(footer!)?.[1];
      expect([...community!.matchAll(/<a href="([^"]+)" target="_blank" rel="noopener noreferrer">([^<]+)<\/a>/g)].map(([, href, title]) => [href, title]), path)
        .toEqual(COMMUNITY.map(({ href, title }) => [href, title]));
    }
  });

  it('has the Your data page, with its sections, the privacy policy, the button that opens Settings → Account and the address for anything else', () => {
    const html = texts[YOUR_DATA_PAGE]!;
    expect(html).toContain('<title>Your data · dagboard.ai</title>');
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"\s*>/);
    const main = /<main class="prose">([\s\S]*?)<\/main>/.exec(html)![1]!;
    expect([...main.matchAll(/<h([12])(?: id="([^"]+)")?>([^<]+)<\/h\1>/g)].map(([, level, id, title]) => [level, id, title])).toEqual([
      ['1', undefined, 'Your data'],
      ['2', 'without-an-account', 'Without an account'],
      ['2', 'with-an-account', 'With an account'],
      ['2', 'anything-else', 'Anything else'],
      ['2', 'how-long-it-takes', 'How long it takes'],
    ]);
    expect([...main.matchAll(/<a (?:class="([^"]+)" )?href="([^"]+)">([^<]+)<\/a>/g)].map(([, kind, href, label]) => [kind, href, text(label!)])).toEqual([
      [undefined, '/legal/privacy/', 'Privacy Policy'],
      ['button primary', '/~?settings=account', 'Open Settings → Account'],
      [undefined, `mailto:${PRIVACY_EMAIL}`, PRIVACY_EMAIL],
    ]);
    expect(PRIVACY_EMAIL).toBe('privacy@dagboard.ai');
    expect(text(main)).toContain('dagboard.ai keeps nothing about you on our servers.');
    expect(text(main)).toContain('We answer within one month, as the GDPR requires.');
    // Not a Termly document's page, and no script, which works without JavaScript
    expect(html).not.toMatch(/<iframe|<script/);
  });

  it("shows a card per sample, mixed across the categories, each one link that opens the sample in the app, with its picture, on the gallery's page", () => {
    const html = texts['samples/index.html']!;
    const cards = [...html.matchAll(/<li class="card" data-sample="([^"]+)"[^>]*>([\s\S]*?)<\/li>\n(?=<li class="card"|<\/ul>)/g)];
    const mixed = mixedSamples(SAMPLES);
    expect(cards.map(([, file]) => file)).toEqual(mixed.map((sample) => sample.file));
    cards.forEach(([, , card], i) => {
      const sample = mixed[i]!;
      // One link, the whole card, named by the title and described by the line, with no Open button
      expect([...card!.matchAll(/<a\b[^>]*>/g)].map(([tag]) => tag)).toEqual([
        `<a class="card-link" href="/samples/${sample.file}" aria-labelledby="sample-${sample.file}" aria-describedby="sample-${sample.file}-line">`,
      ]);
      expect(card!.trim()).toMatch(/^<a [^>]*>[\s\S]*<\/a>$/);
      // Under the page's <h1>, with no level skipped
      expect(card).toContain(`<h2 id="sample-${sample.file}">`);
      expect(card).not.toMatch(/>\s*Open\s*</);
      // The picture of its first chart, the app's own file, which every sample has
      expect(card).toContain(`<img src="/samples/${previewName(sample)}" alt=""`);
      expect(text(card!)).toContain(sample.line);
      expect([...card!.matchAll(/<li title="([^"]+)">([^<]*)<\/li>/g)].map(([, label, value]) => [label, value]))
        .toEqual([['Category', sample.category], ['Language', sampleLanguage(sample)], ...(sampleData(sample) === undefined ? [] : [['Data', sampleData(sample)]])]);
      // The facts end it: the credit and licence are in the sample's description and the app's licences
      expect(card!.trim()).toMatch(/<\/ul>\s*<\/a>$/);
      expect(text(card!)).not.toContain(sample.licence);
    });
  });

  it("puts the search and filters above the gallery's cards, hidden until its script shows them, which the page loads from the site's files", () => {
    const html = texts['samples/index.html']!;
    expect(html).toMatch(/<div class="gallery-tools" role="search" aria-label="Samples" data-gallery-tools hidden>[\s\S]*<\/div>\s*<p class="gallery-none"[^>]*hidden>[\s\S]*<ul class="gallery">/);
    expect(html).toContain('<input type="search" name="q"');
    // Use shows once the index gives samples their uses; Topic, Language and Data have more than one value among the samples
    const filters = [...html.matchAll(/<(?:select|input type="radio") name="(\w+)"/g)].map(([, name]) => name);
    expect([...new Set(filters)]).toEqual([...(SAMPLES.some((sample) => sample.uses !== undefined) ? ['use'] : []), 'language', 'data', 'topic'].sort((a, b) =>
      ['language', 'data', 'use', 'topic'].indexOf(a) - ['language', 'data', 'use', 'topic'].indexOf(b)));
    expect(html).toContain(`<span role="status" data-gallery-count>${SAMPLES.length} samples</span>`);
    const scripts = Object.keys(files).filter((path) => /\.[cm]?js$/.test(path) && !path.startsWith('assets/'));
    const own = scripts.find((path) => path.startsWith(`${IN_APP_ASSETS}samples-`));
    expect(own).toMatch(new RegExp(`^${IN_APP_ASSETS}samples-[\\w-]{8}\\.js$`));
    expect([...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(([tag]) => tag)).toEqual([`<script type="module" crossorigin src="/${own}"></script>`]);
  });

  it("gives each docs page the docs' menu, with the page itself as the current one, and a title and description", () => {
    const menu = ['/docs/', ...DOCS.map(({ path }) => `/docs/${path}/`)];
    for (const [path, html] of pages().filter(([p]) => p.startsWith('docs/'))) {
      const nav = /<nav class="docs-menu" aria-label="Docs">([\s\S]*?)<\/nav>/.exec(html)?.[1];
      expect(nav, path).toBeDefined();
      expect([...nav!.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href)).toEqual(menu);
      expect([...nav!.matchAll(/<a href="([^"]+)" aria-current="page">/g)].map(([, href]) => href)).toEqual([`/${path.replace(/index\.html$/, '')}`]);
      expect(html, path).toMatch(/<title>([^<]+ · )?dagboard\.ai docs<\/title>/);
      expect(html, path).toMatch(/<meta\s+name="description"\s+content="[^"]+"\s*>/);
      expect(html, path).toMatch(/<main class="docs">\s*<nav class="docs-menu"[\s\S]*<\/nav>\s*<article class="prose">\s*(?:<p class="eyebrow">Docs<\/p>\s*)?<h1>/);
    }
    // The index links every page, with each page's title
    const index = texts['docs/index.html']!;
    for (const { title } of DOCS) expect(text(index)).toContain(title);
    for (const { path } of DOCS) expect(index).toContain(`<a href="/docs/${path}/">`);
  });

  it("names nothing a docs page shouldn't: no size or timing, and no link to the source in its text", () => {
    for (const [path, html] of pages().filter(([p]) => p.startsWith('docs/'))) {
      expect(text(html), path).not.toMatch(/\b\d+(\.\d+)?\s?(KiB|MiB|GiB|KB|MB|GB|ms|s|seconds?|minutes?)\b/i);
      // A page may name GitHub, where a user's repos are, but its text links nowhere there: only
      // the footer links the public repo, as the community's
      const main = /<main[\s>][\s\S]*<\/main>/.exec(html)?.[0];
      expect(main, path).toBeDefined();
      expect(main, path).not.toMatch(/href="[^"]*github/i);
    }
  });

  it("links out only to the community's links, from each legal page, to its Termly document, and from Your data, to its email, and the app on its origin", () => {
    for (const [path, html] of pages()) {
      expect(html, path).not.toContain(APP);
      const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(([, href]) => href!).filter((href) => /^[a-z]+:/.test(href));
      // The footer's GitHub and Discord, from every page, and on the press kit, its source's link and,
      // without an address of its own, the community's links for the press, before them
      const community = ['https://github.com/micro-quant/dagboard', 'https://discord.gg/JAra84ZFuR'];
      const press = PRESS.contact === undefined ? ['https://github.com/micro-quant/dagboard', ...community] : ['https://github.com/micro-quant/dagboard'];
      expect(links.filter((href) => /^https:\/\/(discord\.gg|github\.com)\//.test(href)), path).toEqual(path === PRESS_KIT_PAGE ? [...press, ...community] : community);
      const outside = links.filter((href) => !COMMUNITY.some((link) => link.href === href));
      if (legal(path)) expect(outside, path).toEqual([legal(path)!.document]);
      else if (path === YOUR_DATA_PAGE) expect(outside, path).toEqual([`mailto:${PRIVACY_EMAIL}`]);
      else if (path === PRESS_KIT_PAGE) expect(outside, path).toEqual(PRESS.contact === undefined ? [] : [`mailto:${PRESS.contact}`]);
      else expect(outside, path).toEqual([]);
    }
  });

  it("has the press kit, linked from the footer only, with the gallery's count of samples, the logos to download, and a contact", () => {
    const html = texts[PRESS_KIT_PAGE]!;
    expect(PRESS_PAGE).toEqual({ href: '/press/', title: 'Press' });
    // Linked from the footer, and from no page's text
    for (const [path, page] of pages()) {
      const main = /<main[\s>][\s\S]*<\/main>/.exec(page)![0];
      expect(main, path).not.toContain('href="/press/"');
    }
    const facts = text(/<table class="press-facts">[\s\S]*?<\/table>/.exec(html)![0]);
    expect(facts).toContain(`${SAMPLES.length} sample dagboards`);
    expect(facts).toContain('Apache License 2.0');
    expect(facts).toContain('app.example.test');
    expect(html).toContain('<a href="/samples/">');
    // Each logo to download is the app's own file, under a name that says what it is
    for (const { source, name } of PRESS_LOGOS) {
      expect(html).toContain(`<a href="/${PRESS_FOLDER}${name}" download="${name}">`);
      expect(files[`${PRESS_FOLDER}${name}`]!.equals(readFileSync(new URL(`../../client/app/public/${source}`, import.meta.url))), name).toBe(true);
    }
    // Their pictures are the site's hashed files
    expect([...html.matchAll(/<span class="press-logo-tile [a-z]+"><img src="([^"]+)"/g)].map(([, src]) => src!.replace(/-[\w-]{8}\./, '.'))).toEqual(
      PRESS_LOGOS.map(({ source }) => `/${IN_APP_ASSETS}${source}`),
    );
    // No screenshot or contact yet: no Screenshots section, and the community's links for the press
    expect(PRESS).toEqual({ screenshots: [] });
    expect(html).not.toContain('id="screenshots"');
    expect(text(html)).toContain('For press questions, reach the team on GitHub or Discord.');
    // and the source's link, the public repo the app's config names
    expect(html).toContain('<th scope="row">Source</th><td><a href="https://github.com/micro-quant/dagboard">github.com/micro-quant/dagboard</a></td>');
    // No number but the samples' count, and no quote
    expect(text(/<main[\s>][\s\S]*<\/main>/.exec(html)![0]).match(/\d+/g)).toEqual([String(SAMPLES.length), '2', '0', '512', '512']);
    expect(html).not.toMatch(/<blockquote|&quot;|“/);
  });

  it("names the app's host in the docs, and links its gallery's page", () => {
    expect(texts['docs/index.html']).toContain('the app at app.example.test');
    expect(texts['docs/getting-started/index.html']).not.toMatch(/href="\/samples"/);
  });

  it('resolves every link of its own, to a file and to an id in it, and leaves the paths of the app to it', () => {
    expect(brokenLinks({ ...Object.fromEntries(Object.keys(files).map((path) => [path, ''])), ...texts })).toEqual([]);
  });

  it('loads no script but the gallery\'s, no inline style or form, and nothing from another origin but the legal pages\' Termly frames, with no Plausible site', () => {
    for (const [path, html] of pages()) {
      expect(html.replace(path === 'samples/index.html' ? /<script type="module" crossorigin src="[^"]+"><\/script>/ : /^$/, ''), path)
        .not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=|javascript:|<form|<object|<embed|<base/i);
      // A legal page has one frame, its Termly document, and no other page has one
      const frames = [...html.matchAll(/<iframe\b[^>]*>/g)].map(([tag]) => /\ssrc="([^"]*)"/.exec(tag)?.[1]);
      expect(frames, path).toEqual(legal(path) ? [legal(path)!.document] : []);
      for (const frame of frames) expect(frame!.startsWith(`${TERMLY}/`), path).toBe(true);
      // Every other load (a src, a srcset or a <link>'s href) is the site's own file, but the
      // gallery's pictures, which are the app's own files beside its samples
      const loads = [
        ...[...html.replace(/<iframe\b[^>]*>/g, '').matchAll(/\s(?:src|srcset)="([^"]*)"/g)].map(([, url]) => url!),
        ...[...html.matchAll(/<link [^>]*href="([^"]*)"/g)].map(([, url]) => url!),
      ];
      expect(loads.length, path).toBeGreaterThan(0);
      for (const url of loads) {
        if (path === 'samples/index.html' && url.startsWith('/samples/')) expect(url, path).toMatch(/^\/samples\/[\w.-]+\.svg$/);
        else expect(url, path).toMatch(new RegExp(`^/${IN_APP_ASSETS}[\\w.-]+$`));
      }
    }
    // The stylesheet imports nothing, and loads only the app's two fonts, as the build's own files
    for (const [path, css] of Object.entries(texts).filter(([p]) => p.endsWith('.css'))) {
      expect(css, path).not.toMatch(/@import/);
      const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(([, url]) => url!);
      expect(urls.map((url) => url.replace(/-[\w-]{8}\.woff2$/, '.woff2')), path).toEqual([
        `/${IN_APP_ASSETS}geist-latin-wght-normal.woff2`,
        `/${IN_APP_ASSETS}geist-mono-latin-wght-normal.woff2`,
      ]);
      for (const url of urls) expect(Object.keys(files), path).toContain(url.slice(1));
    }
  });

  it('sets its links and its text in colours that read at least 4.5:1 on the page and its panels, in light and in dark', () => {
    const css = readFileSync(join(import.meta.dirname, '..', 'src', 'theme.css'), 'utf8');
    const light = /:root,\s*\.on-night\s*\{([^}]*)\}/.exec(css)![1]!;
    const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)![1]!;
    const color = (block: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6});`).exec(block)![1]!;
    for (const block of [light, dark]) {
      for (const text of ['--teal-600', '--ink-600', '--ink-500', '--ink-400']) {
        for (const background of ['--surface', '--surface-subtle', '--card']) {
          expect(contrast(color(block, text), color(block, background)), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("lists the app's home and every page in its sitemap, at the app's URL, which robots.txt names", () => {
    const sitemap = files['sitemap.xml']!.toString('utf8');
    const urls = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, url]) => url);
    expect(urls).toEqual([APP, ...pages().map(([path]) => `${APP}${path.replace(/index\.html$/, '')}`).sort()]);
    expect(urls).toContain(`${APP}docs/${DOCS[0]!.path}/`);
    expect(sitemap).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n/);
    expect(files['robots.txt']!.toString('utf8')).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${APP}sitemap.xml\n`);
  });

  it('has no placeholder left for a human to fill', () => {
    expect(warnings.join('\n')).not.toContain('placeholder(s) to fill');
  });
});

describe('the landing page', () => {
  const landing = () => texts[LANDING_FILE]!;
  const hero = () => /<section class="hero"[\s\S]*?<\/section>/.exec(landing())![0];

  it('starts with the script that sends a device that has opened the app to it, before anything else loads, which the policy names by its hash', () => {
    expect(landing()).toMatch(/<head>\s*<script>/);
    const inline = [...landing().matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, script]) => script!);
    expect(inline).toEqual([RETURNING_SCRIPT]);
    expect(siteHeaders()['Content-Security-Policy']).toContain(`'sha256-${createHash('sha256').update(inline[0]!).digest('base64')}'`);
  });

  it('has nothing in its hero but the question, the prompt, a few samples and the cue to scroll, which leads to the rest', () => {
    expect(text(hero()).replace(/\s+/g, ' ').trim()).toMatch(/^What do you want to build\? Or play with a sample, no AI needed .* All samples$/);
    const links = [...hero().matchAll(/<li><a href="([^"]+)">/g)].map(([, href]) => href);
    expect(links).toEqual(['/samples/home-solar', '/samples/premier-league-2023-24', '/samples/co2-at-mauna-loa', '/samples/']);
    expect(hero()).toMatch(/<form class="prompt" data-prompt>/);
    expect(hero()).toMatch(/<a class="scroll-cue" href="#more" aria-label="Scroll to find out more"/);
    expect(landing().indexOf('id="more"')).toBeGreaterThan(landing().indexOf(hero()) + hero().length - 1);
  });

  it('opens the app at /~, and real samples, with their pictures', () => {
    expect(landing()).toMatch(/<a class="btn [^"]*" href="\/~" data-try>Try it<\/a>/);
    const samples = [...landing().matchAll(/<a class="sample-card[^"]*" href="\/samples\/([^"]+)">/g)].map(([, file]) => file);
    expect(samples).toEqual(mixedSamples(SAMPLES).slice(0, 8).map((sample) => sample.file));
    for (const file of samples) expect(landing()).toContain(`src="/samples/${previewName(SAMPLES.find((sample) => sample.file === file)!)}"`);
    expect(text(landing())).toContain(`All ${SAMPLES.length} samples`);
  });

  it("links the site's pages, the legal pages and the community in its footer", () => {
    const footer = /<footer class="site-footer">([\s\S]*?)<\/footer>/.exec(landing())![1]!;
    expect([...footer.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href)).toEqual([...NAV, ...ABOUT, ...COMMUNITY, ...FOOTER].map(({ href }) => href));
  });

  it('has no inline style or handler, and loads only the site\'s files and the samples\' pictures', () => {
    expect(landing()).not.toMatch(/<style|\sstyle=|\son[a-z]+=|javascript:|<iframe/i);
    for (const [, url] of landing().matchAll(/\s(?:src|srcset)="([^"]*)"/g)) expect(url).toMatch(new RegExp(`^/(${IN_APP_ASSETS}|samples/)[\\w.-]+$`));
    // Its sections' script waits for the visitor to scroll
    expect(landing()).not.toContain('islands');
  });
});

describe('the release build', () => {
  it('passes, with no placeholder left', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'site-release-'));
    try {
      await expect(build({ ...siteConfig({ app: APP, outDir }), configFile: false, logLevel: 'silent', mode: 'release' }))
        .resolves.toBeDefined();
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('the site with analytics', () => {
  let outDir: string;
  let built: Record<string, Buffer>;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'site-analytics-'));
    await build({ ...siteConfig({ app: APP, outDir, plausible: 'dagboard.ai' }), configFile: false, logLevel: 'silent' });
    built = read(outDir);
  });

  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  const builtPages = () => Object.entries(built).filter(([path]) => path.endsWith('.html') && path !== LANDING_FILE).map(([path, html]) => [path, html.toString('utf8')] as const);

  it("loads the analytics script on every page, the site's own file in site/, which the gallery's script imports on its page, with no inline script", () => {
    const scripts = Object.keys(built).filter((path) => /\.[cm]?js$/.test(path)).sort();
    expect(scripts).toEqual([
      ...['analytics', 'index', 'islands', 'samples'].map((name) => expect.stringMatching(new RegExp(`^${IN_APP_ASSETS}${name}-[\\w-]{8}\\.js$`))),
    ]);
    const [analytics, landing, , gallery] = scripts as [string, string, string, string];
    // The landing page's imports it too
    expect(built[landing]!.toString('utf8')).toContain(analytics.slice(IN_APP_ASSETS.length));
    expect(built[gallery]!.toString('utf8')).toContain(analytics.slice(IN_APP_ASSETS.length));
    expect(builtPages().map(([path]) => path).sort()).toEqual(pages().map(([path]) => path).sort());
    for (const [path, html] of builtPages()) {
      expect([...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(([tag]) => tag), path)
        .toEqual([`<script type="module" crossorigin src="/${path === 'samples/index.html' ? gallery : analytics}"></script>`]);
      expect(html, path).not.toMatch(/<style|\sstyle=|\son[a-z]+=|javascript:|<form|<base/i);
    }
  });

  it("counts for the build's site, and sends only to Plausible", () => {
    const script = Object.entries(built).find(([path]) => /analytics-[\w-]{8}\.js$/.test(path))![1].toString('utf8');
    expect(script).toMatch(/["`]dagboard\.ai["`]/);
    expect([...new Set(script.match(/https?:\/\/[^"'`\s)]+/g))]).toEqual(['https://plausible.io/api/event']);
  });
});
