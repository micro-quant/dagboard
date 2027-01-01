// The pages plugin on fixture pages: the gallery's cards, the docs' menu,
// the docs pages from the app's files, the legal pages' frames, the app on the pages'
// origin, the address for privacy requests, the press kit's parts, the layout, the link check, which leaves the app's paths to it, the placeholders'
// list and the release build's placeholder check, and the sitemap and robots.txt.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Sample } from '@microquant/samples';
import { build } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ABOUT, appUrl, brokenLinks, docArticle, DOCS, docsMenu, focusableCode, FOOTER, gallery, isSitePath, LEGAL, legalFrame, NAV, pages, placeholders, PRIVACY_EMAIL,
  privacyEmail, robots, siteLink, sitemap, YOUR_DATA,
} from '../vite/pages.ts';
import { PRESS_FOLDER, PRESS_LOGOS, pressContact, pressFacts, pressScreenshots, type PressKit } from '../vite/press.ts';

const APP = 'https://app.example.test/';

const SAMPLE: Sample = {
  id: 'Rates <&> "spreads"',
  file: 'rates & spreads',
  line: "A sample's line.",
  tags: ['sample', 'rates'],
  credit: 'Data: the Bank (bank.example.org/data/), via feeds.bank.rates, under bank.example.org/terms.',
  licence: 'Reuse with the source.',
  category: 'Finance',
};

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'site-pages-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, contents: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

const page = (main: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>${main}</body></html>`;

/** Builds the fixture pages, by their paths under src/, with the pages and files the layout links to, and gives the first one built. */
async function buildPages(input: string[], mode = 'production', privacy?: string, press?: PressKit) {
  write('src/site.css', 'body { margin: 0; }');
  // The landing page, which the header's logo links to
  write('src/index.html', page('<main><h1>Landing</h1></main>'));
  write('src/landing/landing.css', 'body { margin: 0; }');
  write('src/landing/landing.ts', 'export {};');
  input.push('index.html');
  // The footer's legal pages and Your data, unless the test has its own
  for (const { path } of [...LEGAL, YOUR_DATA]) {
    if (input.includes(`legal/${path}/index.html`)) continue;
    write(`src/legal/${path}/index.html`, page('<main><p>Legal</p></main>'));
    input.push(`legal/${path}/index.html`);
  }
  // The header's Docs and Samples, unless the test has its own
  if (!input.includes('docs/index.html')) {
    write('src/docs/index.html', page('<main><p>Docs</p></main>'));
    input.push('docs/index.html');
  }
  if (!input.includes('samples/index.html')) {
    write('src/samples/index.html', page('<main><p>Samples</p></main>'));
    input.push('samples/index.html');
  }
  // and the footer's press kit
  if (!input.includes('press/index.html')) {
    write('src/press/index.html', page('<main><p>Press</p></main>'));
    input.push('press/index.html');
  }
  const outDir = join(root, 'dist');
  await build({
    root: join(root, 'src'), configFile: false, logLevel: 'silent', mode, publicDir: false,
    plugins: [pages({ app: APP, samples: [SAMPLE], ...(privacy !== undefined && { privacy }), ...(press !== undefined && { press }) })],
    build: { outDir, assetsInlineLimit: 0, rolldownOptions: { input: input.map((path) => join(root, 'src', path)) } },
  });
  return readFileSync(join(outDir, input[0]!), 'utf8');
}

describe('the gallery', () => {
  it("escapes the sample's text, makes the whole card one link to its file in the app, on the page's origin, with its picture, line and facts, which end it", () => {
    const html = gallery([SAMPLE]);
    expect(html.slice(html.indexOf('<ul class="gallery">'))).toBe(`<ul class="gallery">
<li class="card" data-sample="rates &amp; spreads" data-use="" data-topic="finance" data-language="python" data-data="" data-search="rates Data: the Bank (bank.example.org/data/), via feeds.bank.rates, under bank.example.org/terms.">
  <a class="card-link" href="/samples/rates%20%26%20spreads" aria-labelledby="sample-rates---spreads" aria-describedby="sample-rates---spreads-line">
    <span class="card-tile"><img src="/samples/rates%20%26%20spreads.svg" alt="" width="240" height="100" loading="lazy"></span>
    <h2 id="sample-rates---spreads">Rates &lt;&amp;&gt; &quot;spreads&quot;</h2>
    <p class="card-line" id="sample-rates---spreads-line">A sample&#39;s line.</p>
    <ul class="facts"><li title="Category">Finance</li><li title="Language">Python</li></ul>
  </a>
</li>
</ul>`);
  });

  it("names a sample's language and data by its tags", () => {
    const facts = (tags: string[]) => [...gallery([{ ...SAMPLE, tags }]).matchAll(/<li title="([^"]+)">([^<]+)<\/li>/g)].map(([, label, value]) => `${label}: ${value}`);
    expect(facts(['sample', 'synthetic data'])).toEqual(['Category: Finance', 'Language: Python', 'Data: Made-up data']);
    expect(facts(['sample', 'R', 'public data'])).toEqual(['Category: Finance', 'Language: R', 'Data: Public data']);
    expect(facts(['sample', 'Python and R'])).toEqual(['Category: Finance', 'Language: Python and R']);
  });

  it("puts the search and filters above the cards, hidden for its script to show, with each filter that has two values or more to pick", () => {
    const samples: Sample[] = [
      { ...SAMPLE, file: 'a', uses: ['Teaching', 'Research'], tags: ['sample', 'public data', 'web API'] },
      { ...SAMPLE, file: 'b', uses: ['Personal'], category: 'Sport', tags: ['sample', 'R', 'synthetic data'] },
    ];
    const html = gallery(samples);
    const tools = html.slice(0, html.indexOf('<ul class="gallery">'));
    expect(tools).toMatch(/^<div class="gallery-tools" role="search" aria-label="Samples" data-gallery-tools hidden>/);
    expect(tools).not.toContain('<form');
    expect(tools).toContain('<input type="search" name="q" placeholder="Search samples"');
    const choices = (name: string) => [...tools.matchAll(new RegExp(`<input type="radio" name="${name}" value="([^"]*)"[^>]*><span>([^<]+)</span>`, 'g'))].map(([, value, label]) => [value, label]);
    expect(choices('use')).toEqual([['', 'All'], ['teaching', 'Teaching'], ['research', 'Research'], ['personal', 'Personal']]);
    // Topics in the gallery's order of categories, Finance last
    expect(choices('topic')).toEqual([['', 'All'], ['sport', 'Sport'], ['finance', 'Finance']]);
    const menu = (name: string) => [...(new RegExp(`<select name="${name}">([\\s\\S]*?)</select>`).exec(tools)?.[1] ?? '').matchAll(/<option value="([^"]*)">([^<]+)<\/option>/g)].map(([, value, label]) => [value, label]);
    expect(menu('language')).toEqual([['', 'Any language'], ['python', 'Python'], ['r', 'R']]);
    expect(menu('data')).toEqual([['', 'Any data'], ['public-data', 'Public data'], ['made-up-data', 'Made-up data'], ['live-web-data', 'Live web data']]);
    expect(tools).toContain('<span role="status" data-gallery-count>2 samples</span>');
    expect(html).toContain('data-sample="a" data-use="teaching research" data-topic="finance" data-language="python" data-data="public-data live-web-data"');
    expect(html).toContain('data-sample="b" data-use="personal" data-topic="sport" data-language="r" data-data="made-up-data"');
    // A filter with one value to pick narrows nothing, so it isn't shown, nor Use for an index without uses
    const one = gallery([SAMPLE]);
    expect(one).not.toMatch(/<fieldset|<select/);
    expect(gallery([SAMPLE, { ...SAMPLE, file: 'c', category: 'Sport' }])).not.toContain('name="use"');
  });

  it("takes the app's URL, whose host the docs name, only as http or https, ending in /", () => {
    expect(appUrl('http://localhost:4173/').href).toBe('http://localhost:4173/');
    expect(appUrl('https://dagboard.ai/app/').href).toBe('https://dagboard.ai/app/');
    for (const url of ['https://dagboard.ai/app', 'ftp://dagboard.ai/', 'https://dagboard.ai/?a=1', 'dagboard.ai/']) {
      expect(() => appUrl(url), url).toThrow();
    }
  });
});

describe("the docs' menu", () => {
  it("links the docs' index and each page, in order, and marks the current page", () => {
    const html = docsMenu('/docs/bricks/');
    expect([...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(([, href, title]) => [href, title])).toEqual([
      ['/docs/', 'Docs'],
      ...DOCS.map(({ path, title }) => [`/docs/${path}/`, title]),
    ]);
    expect([...html.matchAll(/aria-current="page"/g)]).toHaveLength(1);
    expect(html).toContain('<a href="/docs/bricks/" aria-current="page">Logic Bricks</a>');
    expect(docsMenu('/docs/')).toContain('<a href="/docs/" aria-current="page">Docs</a>');
  });
});

describe('the docs pages', () => {
  it("link another page at its /docs/ path, a legal page at its own, the app's pages and actions in the app on their origin, a Settings section at its ?settings=, and its gallery's path to the site's page", () => {
    const link = siteLink;
    expect(link({ kind: 'doc', page: 'index', hash: '' })).toBe('href="/docs/"');
    expect(link({ kind: 'doc', page: 'assistant', hash: '#where-the-key-is-kept' })).toBe('href="/docs/assistant/#where-the-key-is-kept"');
    expect(link({ kind: 'app', path: '/legal/privacy' })).toBe('href="/legal/privacy/"');
    expect(link({ kind: 'app', path: '/legal/your-data' })).toBe('href="/legal/your-data/"');
    expect(link({ kind: 'app', path: '/samples' })).toBe('href="/samples/"');
    expect(link({ kind: 'app', path: '/' })).toBe('href="/"');
    expect(link({ kind: 'app', path: '/settings' })).toBe('href="/settings"');
    expect(link({ kind: 'action', action: 'settings/widgets' })).toBe('href="/~?settings=widgets"');
    expect(link({ kind: 'action', action: 'settings/dagboard-to-ai' })).toBe('href="/~?settings=dagboard-to-ai"');
    expect(link({ kind: 'action', action: 'make' })).toBe('href="/~"');
    expect(link({ kind: 'out', href: 'https://developer.mozilla.org/' })).toBe('href="https://developer.mozilla.org/"');
    expect(() => link({ kind: 'app', path: '/legal/nowhere' })).toThrow('no legal page /legal/nowhere');
  });

  it("are the app's files, with their title, description and the next page", () => {
    const index = docArticle('/docs/');
    expect(index.title).toBe('dagboard.ai docs');
    expect(index.article).toMatch(/^<article class="prose">\n<h1>Docs<\/h1>\n/);
    expect(index.article).toContain(`<p class="next">Next: <a href="/docs/${DOCS[0]!.path}/">${DOCS[0]!.title}</a></p>\n</article>`);
    const widgets = docArticle('/docs/widgets/');
    expect(widgets.title).toBe('Widget packages · dagboard.ai docs');
    expect(widgets.description).toBe(DOCS.find(({ path }) => path === 'widgets')!.description);
    expect(widgets.article).toContain('<a href="/docs/dagboards/">Dagboards</a>');
    expect(widgets.article).toContain('<a href="/~">Make</a>');
    expect(widgets.article).toContain('<h2 id="ask-the-assistant-for-one">Ask the assistant for one</h2>');
    expect(docArticle(`/docs/${DOCS.at(-1)!.path}/`).article).toContain('<p class="next">Back to the <a href="/docs/">docs</a></p>');
    for (const page of ['/docs/nowhere/', '/docs/index/', '/docs/bricks', '/privacy/']) expect(() => docArticle(page)).toThrow(`no docs page for ${page}`);
  });

  it('has each code block reachable by the keyboard, where it scrolls sideways on a phone, and named for screen readers', () => {
    expect(focusableCode('<p>Run <code>x</code>:</p>\n<pre><code>x = 1</code></pre>\n<pre class="wide"><code>y</code></pre>')).toBe(
      '<p>Run <code>x</code>:</p>\n<pre tabindex="0" role="group" aria-label="Code"><code>x = 1</code></pre>\n<pre tabindex="0" role="group" aria-label="Code" class="wide"><code>y</code></pre>',
    );
    for (const page of ['/docs/bricks/', '/docs/r-bricks/']) {
      const { article } = docArticle(page);
      expect(article, page).toContain('<pre tabindex="0" role="group" aria-label="Code">');
      expect(article, page).not.toMatch(/<pre(?! tabindex="0")/);
    }
  });
});

describe('the legal frame', () => {
  it("frames the page's Termly document, with a link that opens it", () => {
    const privacy = LEGAL.find(({ path }) => path === 'privacy')!;
    expect(legalFrame('/legal/privacy/')).toBe(
      `<div class="legal-document"><iframe class="legal-frame" title="Privacy Policy" src="${privacy.document}"></iframe></div>\n` +
        `<p class="legal-link">If the document doesn't show, <a href="${privacy.document}">open it on Termly</a>.</p>`,
    );
    for (const { path, document } of LEGAL) expect(legalFrame(`/legal/${path}/`)).toContain(`src="${document}"`);
    expect(() => legalFrame('/privacy/')).toThrow('no legal document for /privacy/');
  });

  it('fails a page with no legal document', () => {
    expect(() => legalFrame('/docs/')).toThrow('no legal document for /docs/');
  });
});

describe("the press kit's parts", () => {
  it('state the facts, with the samples\' count and the app\'s host, and the source only once the config has the repo', () => {
    const without = pressFacts({ samples: 7, host: 'app.example.test' });
    expect(without).toContain('<a href="/samples/">7 sample dagboards</a>');
    expect(without).toContain('<th scope="row">Website</th><td><a href="/#top">app.example.test</a></td>');
    expect(without).not.toContain('<th scope="row">Source</th>');
    expect(pressFacts({ samples: 7, host: 'app.example.test', repo: 'https://github.com/example/app' })).toContain(
      '<th scope="row">Source</th><td><a href="https://github.com/example/app">github.com/example/app</a></td>',
    );
  });

  it('show screenshots only once there are some, each with its text and caption', () => {
    expect(pressScreenshots([])).toBe('');
    const html = pressScreenshots([{ file: 'welcome.png', alt: 'The <welcome>', caption: 'The "welcome"' }]);
    expect(html).toContain('<h2 id="screenshots">Screenshots</h2>');
    expect(html).toContain('<img src="./welcome.png" alt="The &lt;welcome&gt;" loading="lazy">');
    expect(html).toContain('<figcaption>The &quot;welcome&quot;</figcaption>');
  });

  it("give the press contact's address, or else the community's links, or nothing", () => {
    expect(pressContact('press@example.test', [])).toBe('<p>For press questions, email <a href="mailto:press@example.test">press@example.test</a>.</p>');
    const community = [{ href: 'https://github.com/example/app', title: 'GitHub' }, { href: 'https://discord.gg/x', title: 'Discord' }];
    expect(pressContact(undefined, community)).toBe(
      '<p>For press questions, reach the team on <a href="https://github.com/example/app">GitHub</a> or <a href="https://discord.gg/x">Discord</a>.</p>',
    );
    expect(pressContact(undefined, [])).toBe('');
    expect(() => pressContact('the press desk', [])).toThrow(/must be an email address/);
  });

  it('build into the page, with the logos to download in press/ and the screenshots among the site\'s files', async () => {
    write('src/press/welcome.png', 'a picture');
    write(
      'src/press/index.html',
      page('<main><table data-press-facts></table><div data-press-logos></div><div data-press-screenshots></div><div data-press-contact></div></main>'),
    );
    const html = await buildPages(['press/index.html'], 'production', undefined, {
      contact: 'press@example.test',
      screenshots: [{ file: 'welcome.png', alt: 'The welcome', caption: 'The welcome.' }],
    });
    expect(html).toContain('<a href="/samples/">1 sample dagboard</a>');
    expect(html).toMatch(/<img src="\/assets\/welcome-[\w-]{8}\.png" alt="The welcome" loading="lazy">/);
    expect(html).toContain('href="mailto:press@example.test"');
    for (const { name } of PRESS_LOGOS) expect(readFileSync(join(root, 'dist', PRESS_FOLDER, name)).length, name).toBeGreaterThan(0);
  });
});

describe('the pages plugin', () => {
  it("puts each page's <main> in the header, with its docs and gallery and the app at /~, and the footer, with the gallery, the app at /~ and its host, and leaves the app's paths to it", async () => {
    write('src/samples/index.html', page('<main><div data-gallery></div><a href="/settings">Settings</a><a href="%APP_URL%">%APP_HOST%</a></main>'));
    const html = await buildPages(['samples/index.html']);
    expect(html).toMatch(/<body>\s*<header class="site-header">[\s\S]*<\/header>\s*<main[\s>]/);
    expect(html).toMatch(/<\/main>\s*<footer class="site-footer">[\s\S]*<\/footer>\s*<\/body>/);
    const nav = /<nav aria-label="Site">([\s\S]*?)<\/nav>/.exec(html)?.[1];
    expect([...nav!.matchAll(/<a (?:class="([^"]+)" )?href="([^"]+)">([^<]+)<\/a>/g)].map(([, kind, href, title]) => [kind, href, title])).toEqual([
      ...NAV.map(({ href, title }) => [undefined, href, title]),
      ['button', '/~', 'Open the app'],
    ]);
    expect(html).toContain('<li class="card" data-sample="rates &amp; spreads" ');
    // The gallery's script, which Vite bundles into the site's files and loads from the head, deferred as a module
    expect([...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag)).toEqual([expect.stringMatching(/^<script type="module" crossorigin src="\/assets\/[\w.-]+\.js">$/)]);
    expect(html).toContain('<a href="/~">app.example.test</a>');
  });

  it("puts the docs' menu in a docs page, with that page as the current one", async () => {
    write('src/docs/index.html', page('<main><nav data-docs></nav><a href="/docs/getting-started/">Start</a></main>'));
    write('src/docs/getting-started/index.html', page('<main><nav data-docs></nav><p>Start</p></main>'));
    for (const { path } of DOCS.slice(1)) write(`src/docs/${path}/index.html`, page('<main><p>Page</p></main>'));
    await buildPages(['docs/index.html', ...DOCS.map(({ path }) => `docs/${path}/index.html`)]);
    const html = readFileSync(join(root, 'dist', 'docs/getting-started/index.html'), 'utf8');
    expect(html).toContain(docsMenu('/docs/getting-started/'));
    expect(html).toContain('<a href="/docs/">Docs</a>');
  });

  it("puts a docs page's title, description and article in it, from the app's file", async () => {
    const shell = page('<main class="docs"><nav data-docs></nav><article data-doc></article></main>').replace(
      '<title>T</title>',
      '<title>%DOC_TITLE%</title><meta name="description" content="%DOC_DESCRIPTION%">',
    );
    write('src/docs/index.html', shell);
    for (const { path } of DOCS) write(`src/docs/${path}/index.html`, shell);
    await buildPages(['docs/index.html', ...DOCS.map(({ path }) => `docs/${path}/index.html`)]);
    const html = readFileSync(join(root, 'dist', 'docs/bricks/index.html'), 'utf8');
    const bricks = docArticle('/docs/bricks/');
    expect(html).toContain(`<title>${bricks.title}</title>`);
    expect(html).toContain(`<meta name="description" content="${bricks.description}">`);
    expect(html).toContain(`${docsMenu('/docs/bricks/')}${bricks.article}`);
    // With the app's host in its text
    expect(readFileSync(join(root, 'dist', 'docs/index.html'), 'utf8')).toContain(docArticle('/docs/').article.replaceAll('%APP_HOST%', 'app.example.test'));
  });

  it("puts a legal page's Termly document in it, and the legal pages and Your data in the footer", async () => {
    write('src/legal/terms/index.html', page('<main><h1>Terms</h1><div data-legal></div></main>'));
    const html = await buildPages(['legal/terms/index.html']);
    expect(html).toContain(legalFrame('/legal/terms/'));
    const footer = /<footer class="site-footer">([\s\S]*?)<\/footer>/.exec(html)![1]!;
    expect([...footer.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, title]) => ({ href, title }))).toEqual([...NAV, ...ABOUT, ...FOOTER]);
    expect(FOOTER.at(-1)).toEqual({ href: '/legal/your-data/', title: 'Your data' });
  });

  it('puts the address for privacy requests in a page, the default one or the one given', async () => {
    const yourData = page('<main><a href="mailto:%PRIVACY_EMAIL%">%PRIVACY_EMAIL%</a></main>');
    write('src/legal/your-data/index.html', yourData);
    expect(await buildPages(['legal/your-data/index.html'])).toContain(`<a href="mailto:${PRIVACY_EMAIL}">${PRIVACY_EMAIL}</a>`);
    write('src/legal/your-data/index.html', yourData);
    expect(await buildPages(['legal/your-data/index.html'], 'production', 'data@dagboard.ai')).toContain(
      '<a href="mailto:data@dagboard.ai">data@dagboard.ai</a>',
    );
  });

  it('takes as the address for privacy requests only an email address, and none on microquant.io', () => {
    expect(privacyEmail('privacy@dagboard.ai')).toBe('privacy@dagboard.ai');
    for (const address of ['privacy', 'privacy@', 'a b@dagboard.ai', '"x"@dagboard.ai', 'privacy@dagboard.ai?subject=x']) {
      expect(() => privacyEmail(address), address).toThrow('must be an email address');
    }
    for (const address of ['privacy@microquant.io', 'Support@MicroQuant.IO']) expect(() => privacyEmail(address), address).toThrow("can't be on microquant.io");
    expect(() => pages({ app: APP, privacy: 'support@microquant.io' })).toThrow("can't be on microquant.io");
  });

  it('fails a page without exactly one <main>', async () => {
    write('src/docs/index.html', page('<p>No main</p>'));
    await expect(buildPages(['docs/index.html'])).rejects.toThrow('a page needs exactly one <main>');
  });

  it('fails the build on a link of its own to no file, to a page without its slash, or to no id', async () => {
    write('src/docs/index.html', page('<main id="top"><a href="/docs/#top">ok</a><a href="/docs/missing/">x</a><a href="/docs/about">y</a><a href="/legal/missing/">z</a><a href="/docs/#nowhere">w</a></main>'));
    write('src/docs/about/index.html', page('<main><a href="../">up</a><a href="/docs/about/#top">start</a></main>'));
    await expect(buildPages(['docs/index.html', 'docs/about/index.html'])).rejects.toThrow(
      'broken links:\n  docs/index.html: /docs/missing/\n  docs/index.html: /docs/about (a page ends in /)\n  docs/index.html: /legal/missing/\n  docs/index.html: /docs/#nowhere (no element with that id)',
    );
  });

  it("lists the placeholders by page name, and in each page's order, whatever the bundle's order", () => {
    const bundle = {
      'terms/index.html': '<p data-placeholder="company">[company]</p><p data-placeholder="terms">[terms]</p>',
      'assets/site.css': '',
      'privacy/index.html': '<p data-placeholder="date">[date]</p><p data-placeholder="company">[company]</p>',
      'index.html': '<p data-placeholder="host">[host]</p>',
    };
    expect(placeholders(bundle)).toEqual([
      'index.html: host', 'privacy/index.html: date', 'privacy/index.html: company', 'terms/index.html: company', 'terms/index.html: terms',
    ]);
  });

  it("takes as the site's only the root, its folders and its gallery's page, and leaves the other paths to the app", () => {
    for (const path of ['/', '/index.html', '/docs/', '/docs/bricks/', '/legal/privacy/', '/press/', '/press/dagboard-logo-light.svg', '/site/site-1.css', '/samples/', '/samples/index.html', '/robots.txt', '/sitemap.xml']) {
      expect(isSitePath(path), path).toBe(true);
    }
    for (const path of ['/~', '/docs', '/samples', '/samples/co2-at-mauna-loa', '/samples/a.zip', '/docsx/', '/legal', '/press', '/pressx/', '/new', '/robots', '/samples/robots.txt', '/sitemap.xml/x']) {
      expect(isSitePath(path), path).toBe(false);
    }
    expect(brokenLinks({ 'docs/index.html': '<a href="/settings"></a><a href="/samples/x"></a><a href="/docs/x/"></a>' }, isSitePath)).toEqual(['docs/index.html: /docs/x/']);
  });

  it("lists the app's home, then each page at its folder's URL, in a sitemap, with the URLs' special characters escaped", () => {
    expect(sitemap(APP, ['samples/index.html', 'docs/bricks/index.html', 'docs/index.html'])).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://app.example.test/</loc></url>
  <url><loc>https://app.example.test/docs/</loc></url>
  <url><loc>https://app.example.test/docs/bricks/</loc></url>
  <url><loc>https://app.example.test/samples/</loc></url>
</urlset>
`);
    expect(sitemap('https://example.test/a&b/', ['index.html', 'docs/index.html'])).toContain(
      '  <url><loc>https://example.test/a&amp;b/</loc></url>\n  <url><loc>https://example.test/a&amp;b/docs/</loc></url>\n</urlset>',
    );
    expect(() => sitemap('https://example.test/app', [])).toThrow('ending in /');
  });

  it('allows every path in robots.txt, and names the sitemap at the app\'s URL', () => {
    expect(robots(APP)).toBe('User-agent: *\nAllow: /\n\nSitemap: https://app.example.test/sitemap.xml\n');
    expect(robots('https://example.test/app/')).toContain('Sitemap: https://example.test/app/sitemap.xml\n');
  });

  it('writes the sitemap and robots.txt beside the pages', async () => {
    const input: string[] = [];
    await buildPages(input);
    const built = readFileSync(join(root, 'dist', 'sitemap.xml'), 'utf8');
    expect(built).toBe(sitemap(APP, input));
    expect(built).toContain('<loc>https://app.example.test/legal/your-data/</loc>');
    expect(readFileSync(join(root, 'dist', 'robots.txt'), 'utf8')).toBe(robots(APP));
  });

  it('builds in release mode once no placeholder is left', async () => {
    write('src/docs/index.html', page('<main><p>Filled.</p></main>'));
    await expect(buildPages(['docs/index.html'], 'release')).resolves.toContain('<p>Filled.</p>');
    write('src/docs/index.html', page('<main><p data-placeholder="who">[who]</p></main>'));
    await expect(buildPages(['docs/index.html'], 'release')).rejects.toThrow('the release build has 1 placeholder(s) to fill:\n  docs/index.html: who');
  });
});
