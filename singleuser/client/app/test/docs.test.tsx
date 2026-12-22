// @vitest-environment jsdom
// The docs in the app, on the app's harness: they're the dagboard.ai site's pages, which
// the app's release carries, so Learn more's Docs loads them at /docs/, and the app's router
// has no page of them. Every link of every page of src/docs/ names a page, a heading, one of
// the site's pages, a route or an action the app has. Search finds the pages and their headings,
// after the dagboards and bricks, and loads the page chosen.
import { DOCS_RESULTS, searchDocs, type DocResult } from '@microquant/app-shell/docs/DocsSearch.tsx';
import { docAction } from '@microquant/app-shell/routes/DocsRoute.tsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_DOCS } from '../src/docs/app-docs.ts';
import { docPage, DOCS, DOCS_HOME } from '../src/docs/pages.ts';
import { LEGAL } from '../src/legal.ts';
import { GALLERY } from '../src/site-pages.ts';
import { appLink, docLink, renderDoc } from '../vite/docs.ts';
import { click, eventually, find, openApp, typeInto } from './app.tsx';

const textOf = (element: Element | null | undefined) => element?.textContent?.trim();
const ALL = [DOCS_HOME, ...DOCS];
const SOURCES = import.meta.glob<string>('../src/docs/*.html', { query: '?raw', import: 'default', eager: true });
const source = (path: string) => SOURCES[`../src/docs/${path}.html`]!;

afterEach(() => vi.unstubAllGlobals());

describe('the docs', () => {
  it("are the site's pages, which Learn more's Docs loads at /docs/, in this tab", async () => {
    const { router, loaded } = await openApp('/~');
    const learnMore = await eventually(() => {
      const found = [...document.querySelectorAll('[data-testid="sidebar"] button')].find((button) => textOf(button)?.startsWith('Learn more'));
      expect(found).toBeDefined();
      return found!;
    });
    await click(learnMore);
    const item = await eventually(() => {
      const found = [...document.querySelectorAll('[role="menuitem"]')].find((it) => textOf(it.querySelector('.mantine-Menu-itemLabel')) === 'Docs');
      expect(found).toBeDefined();
      return found!;
    });
    expect(item.getAttribute('href')).toBe('/docs/');
    expect(item.getAttribute('target')).toBeNull();
    await click(item);
    await eventually(() => expect(loaded).toEqual(['/docs/']));
    expect(router.state.location.pathname).toBe('/~');
  });

  it.each(['/docs', '/docs/bricks', '/docs/index'])("aren't the app's pages: %s is the site's", async (path) => {
    const { router } = await openApp(path);
    await eventually(() => expect(document.body.textContent).toMatch(/not found/i));
    expect(router.state.matches.map(({ routeId }) => routeId).filter((id) => id.includes('docs'))).toEqual([]);
  });

  it("start with their title, as their file's <h1>, and link only to pages, headings, the site's pages, routes and actions the app has", async () => {
    const { router } = await openApp('/~');
    const rendered = new Map(ALL.map((page) => [page.path, renderDoc(source(page.path), appLink('/'))] as const));
    for (const page of ALL) {
      expect(rendered.get(page.path)!.title, page.path).toBe(page.title);
      for (const [, href] of source(page.path).matchAll(/<a href="([^"]*)"/g)) {
        const link = docLink(href!);
        if (link.kind === 'doc') {
          expect(rendered.has(link.page), `${page.path}: ${href}`).toBe(true);
          if (link.hash) expect(rendered.get(link.page)!.headings.map(({ id }) => id), `${page.path}: ${href}`).toContain(link.hash.slice(1));
        } else if (link.kind === 'app') {
          // A legal page is one of microQuant's documents, and the gallery is the site's page (src/site-pages.ts)
          if (link.path.startsWith('/legal/')) {
            expect(LEGAL.map(({ path }) => `/legal/${path}`), `${page.path}: ${href}`).toContain(link.path);
            continue;
          }
          if (`${link.path}/` === GALLERY.to) continue;
          const matched = router.matchRoutes(link.path, {});
          expect(matched.at(-1)?.routeId, `${page.path}: ${href}`).not.toBe('__root__');
          expect(matched.at(-1)?.routeId, `${page.path}: ${href}`).not.toMatch(/\$$|\/\$\w+$/);
        } else if (link.kind === 'action') {
          expect(docAction(link.action), `${page.path}: ${href}`).toBeDefined();
        }
      }
    }
  });
});

describe('the docs in Search', () => {
  it("come after the dagboards and bricks, once the user types: a page by its title, then its headings, and load the site's page at the one chosen", async () => {
    const { router, loaded } = await openApp('/~');
    await click(await find('[data-testid="sidebar"] button', 'Search'));
    const input = await find<HTMLInputElement>('input[placeholder="Search..."]');
    await find('[data-testid="spotlight-edition-actions"]');
    expect(document.querySelector('[data-testid="spotlight-docs"]')).toBeNull();

    await typeInto(input, 'kept');
    const docs = await find('[data-testid="spotlight-docs"]');
    const categories = [...document.querySelectorAll('[data-testid="spotlight-category"]')];
    expect(categories.length).toBeGreaterThan(0);
    expect(categories.at(-1)!.compareDocumentPosition(docs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const results = () => [...docs.querySelectorAll<HTMLElement>('.mantine-Spotlight-action')];
    expect(results().map((result) => textOf(result.querySelector('.mantine-Text-root')))).toEqual([
      'Where your work is kept',
      'Where the key is kept',
      'Docs',
    ]);

    await click(results()[1]!);
    await eventually(() => expect(loaded).toEqual(['/docs/assistant/#where-the-key-is-kept']));
    expect(router.state.location.pathname).toBe('/~');
  });

  it('match the titles first, then the headings, then the lines that describe the pages, ignoring case, DOCS_RESULTS at most', async () => {
    const headings = await APP_DOCS.loadHeadings();
    expect(Object.keys(headings).sort()).toEqual(ALL.map(({ path }) => path).sort());
    const search = (query: string) => searchDocs(APP_DOCS, headings, query);
    expect(search('  ')).toEqual([]);
    expect(search('nothing like it')).toEqual([]);
    const found = search('BROWSER');
    expect(found).toHaveLength(DOCS_RESULTS);
    expect(found[0]).toEqual({ page: docPage('browsers') });
    const rank = ({ page, heading }: DocResult) => (heading !== undefined ? 1 : /browser/i.test(page.title) ? 0 : 2);
    expect(found.map(rank)).toEqual(found.map(rank).sort());
    expect(found.flatMap(({ heading }) => (heading === undefined ? [] : [heading.text]))).toContain('One browser at a time');
  });
});

describe('renderDoc', () => {
  it('takes the title from the <h1>, gives the other headings ids, and links in the app', () => {
    const page = renderDoc(
      [
        '<h1>Title</h1>',
        '<h2>Where it&#39;s kept</h2>',
        '<h3 id="kept">Kept</h3>',
        '<p>See <a href="bricks.html#in-the-browser">bricks</a>, <a href="index.html">the index</a>, <a href="/samples">samples</a>, <a href="app:make">Make</a> and <a href="https://developer.mozilla.org/">MDN</a>.</p>',
      ].join('\n'),
      appLink('/app/'),
    );
    expect(page.title).toBe('Title');
    expect(page.headings).toEqual([
      { depth: 2, text: "Where it's kept", id: 'where-it-s-kept' },
      { depth: 3, text: 'Kept', id: 'kept' },
    ]);
    expect(page.html).not.toContain('<h1');
    expect(page.html).toContain('<h2 id="where-it-s-kept">Where it&#39;s kept</h2>');
    expect(page.html).toContain('<h3 id="kept">Kept</h3>');
    expect(page.html).toContain('<a href="/app/docs/bricks#in-the-browser" data-to="/docs/bricks#in-the-browser">bricks</a>');
    expect(page.html).toContain('<a href="/app/docs" data-to="/docs">the index</a>');
    expect(page.html).toContain('<a href="/app/samples" data-to="/samples">samples</a>');
    expect(page.html).toContain('<a href="#" data-action="make">Make</a>');
    expect(page.html).toContain('<a href="https://developer.mozilla.org/" target="_blank" rel="noopener noreferrer">MDN</a>');
  });

  it('refuses a page with no title, two titles, a heading or a link it cannot place', () => {
    expect(() => renderDoc('<p>Text</p>', appLink('/'))).toThrow('a docs page starts with its title');
    expect(() => renderDoc('<h1>One</h1>\n<h1>Two</h1>', appLink('/'))).toThrow('a docs page has one <h1>');
    expect(() => renderDoc('<h1>One</h1>\n<h4>Deep</h4>', appLink('/'))).toThrow('a docs page has <h2> and <h3> headings only');
    expect(() => renderDoc('<h1>One</h1>\n<h2>A</h2>\n<h2>A</h2>', appLink('/'))).toThrow('two headings of a docs page have the id a');
    expect(() => renderDoc('<h1>One</h1>\n<h2 class="x">A</h2>', appLink('/'))).toThrow('a docs heading has an id');
    expect(() => renderDoc('<h1>One</h1>\n<a href="bricks/">x</a>', appLink('/'))).toThrow('a docs link names a page by its file');
    expect(() => renderDoc('<h1>One</h1>\n<a href="/samples" target="_blank">x</a>', appLink('/'))).toThrow('a docs link has an href and nothing else');
  });
});
