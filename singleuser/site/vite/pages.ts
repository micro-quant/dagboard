// A Vite plugin for the site's pages: the landing page, the docs, the legal pages, the
// gallery and the press kit,
// which the app's release holds and which link the app on their own origin.
//
// Each page in src/ has its <title>, its description and one <main>. The landing page, at the root,
// has its own header, and its sections come from src/landing/ (landing.ts). The plugin gives every other
// page the shared layout: the head, with the stylesheet and the favicons; and the header, with the
// logo, NAV's links and Open the app. Every page, the landing page too, has the same footer, with
// the site's pages, the legal pages, Your data, the press kit and the community's links: GitHub, Discord and the mailing list, those the app's config has. When the
// build counts page views, the head also loads the site's analytics script,
// src/analytics.ts.
//
// It fills the gallery from @microquant/samples' index, or the samples it's given; the docs' menu
// from DOCS; each docs page from the app's file of it; and each legal page's Termly document from
// LEGAL; and the press kit's fact sheet, logos, screenshots and contact (press.ts), with its logos
// to download in press/. It puts the app's home at /~ for %APP_URL%, its host for %APP_HOST%, and the
// address for privacy requests for %PRIVACY_EMAIL%.
//
// Then it checks the build: every internal link of its own and file resolves, and the
// placeholders that a human fills are listed, or fail the build in `vite build --mode release`.
// And it writes the crawlers' files at the root: sitemap.xml, with the landing page and every page,
// at the app's URL, and robots.txt, which names it.
import { createReadStream, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legalDocuments, TERMLY } from '@microquant/contracts/legal';
import { CATEGORIES, mixedSamples, SAMPLES, USES, type Sample } from '@microquant/samples';
import type { Plugin, Rollup } from 'vite';
import { APP_CONFIG } from '../../client/app/src/config.ts';
import { HOME_PATH, LANDING_PATH } from '../../client/app/src/home-path.ts';
import { DOCS, DOCS_HOME, docPage, nextDoc } from '../../client/app/src/docs/pages.ts';
import { renderDoc, type LinkAttributes } from '../../client/app/vite/docs.ts';
import { escape } from './html.ts';
import { heroSamples, LANDING_SCRIPT, LANDING_STYLES, landingSamples, landingSections, RETURNING_SCRIPT } from './landing.ts';
import { PRESS, PRESS_FOLDER, PRESS_LOGOS, PRESS_PAGE, pressContact, pressFacts, pressLogos, pressScreenshots, type PressKit } from './press.ts';

/** The app's files that the site shows: its logos and favicons, which a human replaces in one place. */
const BRAND = fileURLToPath(new URL('../../client/app/public/', import.meta.url));

/** The app whose host the docs name by default. */
export const APP_URL = 'https://dagboard.ai/';

/** The mode in which a placeholder fails the build. */
const RELEASE_MODE = 'release';

interface PagesOptions {
  /** The app's URL, ending in `/`, whose host the docs name. The pages link the app on their own origin, at `/~`. */
  app: string;
  /** The samples the gallery shows. Default: the index's. */
  samples?: Sample[];
  /** Whether each page loads the analytics script, which counts its views. Default: no, and no page has it. */
  analytics?: boolean;
  /** The address that the Your data page names for privacy requests, %PRIVACY_EMAIL%. Default: PRIVACY_EMAIL. */
  privacy?: string;
  /** The press kit's contact and screenshots. Default: PRESS. */
  press?: PressKit;
}

/** The analytics script, src/analytics.ts, which Vite bundles into site/ (IN_APP_ASSETS). */
const ANALYTICS_SCRIPT = '/analytics.ts';

/** The header's links, before Open the app: the docs and the gallery. On a phone, only Open the app shows. */
export const NAV = [
  { href: '/docs/', title: 'Docs' },
  { href: '/samples/', title: 'Samples' },
] as const;

/**
 * In the app's release, the folders that hold only the site's pages and files, from the
 * root, and its one page in a folder of the app's: the gallery, beside the samples' files, whose
 * other paths are the app's. Its host serves them with the site's headers, and its Service Worker
 * leaves them to the network.
 */
export const IN_APP_FOLDERS = ['docs/', 'legal/', PRESS_FOLDER, 'site/'] as const;
export const IN_APP_PAGES = ['samples/'] as const;

/** The landing page, whose app's page the release build moves to app.html. */
export const LANDING_FILE = 'index.html';
/** The crawlers' file, which allows every path and names the sitemap. */
export const ROBOTS_FILE = 'robots.txt';
/** The sitemap: the landing page and every page of the site, so search engines find them without following links. */
export const SITEMAP_FILE = 'sitemap.xml';
/**
 * The site's files at the release's root: the landing page, at the root itself and by its name, and
 * the crawlers' files, which the build writes.
 */
export const IN_APP_FILES = ['', LANDING_FILE, ROBOTS_FILE, SITEMAP_FILE] as const;

/** Where the site's own files go in the app's release, beside the app's assets/. */
export const IN_APP_ASSETS = 'site/';

/**
 * Whether `path`, from the root with its `/`, such as `/docs/bricks/`, is the site's in the app's
 * release: under its folders, or one of its pages, or its index.html, or one of its files at the root,
 * the landing page among them.
 */
export const isSitePath = (path: string): boolean =>
  IN_APP_FOLDERS.some((folder) => path.startsWith(`/${folder}`))
  || IN_APP_PAGES.some((page) => path === `/${page}` || path === `/${page}index.html`)
  || IN_APP_FILES.some((file) => path === `/${file}`);

/** The docs' pages, in their menu's order, each at `/docs/<path>/`, which the app's docs have too. */
export { DOCS };

/** The app's docs, one HTML file per page, which the site's docs pages show. */
const APP_DOCS = fileURLToPath(new URL('../../client/app/src/docs/', import.meta.url));

/**
 * The legal pages, in the footer's order, each at `/legal/<path>/` with microQuant's Termly-hosted document
 * in a frame, as microquant.io shows them: the single-user edition's documents of the list
 * that the app and studio read too. The documents are kept and updated in Termly.
 */
export const LEGAL = legalDocuments('su');

/** Where the legal pages' frames load from, the one origin besides the site's own that its CSP allows. */
export { TERMLY };

/**
 * The page, at `/legal/your-data/`, that says how to get, correct or delete one's personal data,
 * which the privacy policy links for such requests. The footer lists it after the legal pages.
 */
export const YOUR_DATA = { path: 'your-data', title: 'Your data' } as const;

/** The footer's links: the legal pages, in LEGAL's order, then Your data. */
export const FOOTER: readonly { href: string; title: string }[] = [...LEGAL, YOUR_DATA].map(({ path, title }) => ({ href: `/legal/${path}/`, title }));

/**
 * The footer's links out to the community, from the app's config, as the app's welcome lists them:
 * the public repo on GitHub, the Discord that the app's Learn more links too, and the mailing list,
 * each once the config has its URL, which opens in a new tab.
 */
export const COMMUNITY: readonly { href: string; title: string }[] = [
  ...(APP_CONFIG.githubUrl === undefined ? [] : [{ href: APP_CONFIG.githubUrl, title: 'GitHub' }]),
  ...(APP_CONFIG.discordUrl === undefined ? [] : [{ href: APP_CONFIG.discordUrl, title: 'Discord' }]),
  ...(APP_CONFIG.mailingListUrl === undefined ? [] : [{ href: APP_CONFIG.mailingListUrl, title: 'Mailing list' }]),
];

/**
 * The address that the Your data page names for privacy requests by default: privacy's, on
 * dagboard.ai, where Dagboard.ai's own addresses are.
 */
export const PRIVACY_EMAIL = 'privacy@dagboard.ai';

/**
 * The address for privacy requests, checked: an email address, and not on microquant.io, which
 * redirects only and which the release's artifact scan refuses as the multi-user edition's.
 */
export function privacyEmail(address: string): string {
  if (!/^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(address)) throw new Error(`the address for privacy requests must be an email address, not ${address}`);
  if (/@microquant\.io$/i.test(address)) throw new Error(`the address for privacy requests can't be on microquant.io, which the single-user edition doesn't name: ${address}`);
  return address;
}

/** The app's URL, checked: absolute, http or https, and ending in `/`. */
export function appUrl(url: string): URL {
  const parsed = new URL(url);
  if (!/^https?:$/.test(parsed.protocol) || !parsed.pathname.endsWith('/') || parsed.search || parsed.hash) {
    throw new Error(`the app's URL must be an http or https URL ending in /, not ${url}`);
  }
  return parsed;
}

/**
 * A sample's picture, an SVG of its first chart, which the app's release holds beside its bundle
 * (@microquant/samples' previewName), and which every sample has (its samples.test.ts).
 */
const samplePicture = (sample: Pick<Sample, 'file'>) => `/samples/${encodeURIComponent(sample.file)}.svg`;

/** The language a sample's bricks are in, by its tags: R, Python and R, or Python. */
export function sampleLanguage(sample: Pick<Sample, 'tags'>): string {
  if (sample.tags.includes('Python and R')) return 'Python and R';
  return sample.tags.includes('R') ? 'R' : 'Python';
}

/** Where a sample's data comes from, by its tags: made up, or public, or undefined when they say neither. */
export function sampleData(sample: Pick<Sample, 'tags'>): string | undefined {
  if (sample.tags.includes('synthetic data')) return 'Made-up data';
  return sample.tags.includes('public data') ? 'Public data' : undefined;
}

/** Where a sample's data is, by its tags: its sampleData, and live from the web when a web API gives it. */
export function sampleDataKinds(sample: Pick<Sample, 'tags'>): string[] {
  const data = sampleData(sample);
  return [...(data === undefined ? [] : [data]), ...(sample.tags.includes('web API') ? [LIVE_DATA] : [])];
}

/** A sample's data that a web API gives when it computes, which the Data filter names. */
export const LIVE_DATA = 'Live web data';

/** A filter's value as the page's address and the cards name it: in lower case, with a hyphen for each run of other characters. */
export const filterSlug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The gallery's filters, in the bar's order, each by its name in the page's address: what a sample
 * suits, its category, its bricks' language and where its data is, with the values each can take in
 * their order. A sample can have several uses and kinds of data, and one category and language.
 * Use and Topic are rows of choices, to browse by; Language and Data are menus beside the search.
 */
export const GALLERY_FILTERS = [
  { name: 'use', label: 'Use', all: 'All', kind: 'choices', order: USES as readonly string[], of: (sample: Sample) => sample.uses ?? [] },
  { name: 'topic', label: 'Topic', all: 'All', kind: 'choices', order: CATEGORIES as readonly string[], of: (sample: Sample) => [sample.category] },
  { name: 'language', label: 'Language', all: 'Any language', kind: 'menu', order: ['Python', 'R', 'Python and R'], of: (sample: Sample) => [sampleLanguage(sample)] },
  { name: 'data', label: 'Data', all: 'Any data', kind: 'menu', order: ['Public data', 'Made-up data', LIVE_DATA], of: sampleDataKinds },
] as const;

/** The values of `filter` that some of `samples` have, in its order: a filter none of them has, such as Use for an index without uses, has none. */
const filterValues = (filter: (typeof GALLERY_FILTERS)[number], samples: readonly Sample[]): string[] =>
  filter.order.filter((value) => samples.some((sample) => (filter.of(sample) as readonly string[]).includes(value)));

/**
 * The gallery's search and filters, above its cards, which only its script (src/gallery.ts) shows,
 * so that without it the page shows every sample and nothing that does nothing. No <form>, since
 * nothing is sent: the script filters the cards as the visitor types and picks. A filter with fewer
 * than two values, which wouldn't narrow anything, isn't shown. The count of the samples shown, and
 * the line when none is, are live, for screen readers.
 */
export function galleryTools(samples: readonly Sample[]): string {
  const filters = GALLERY_FILTERS.map((filter) => ({ filter, values: filterValues(filter, samples) })).filter(({ values }) => values.length > 1);
  const menus = filters.filter(({ filter }) => filter.kind === 'menu').map(({ filter, values }) => `
    <label class="gallery-menu"><span>${filter.label}</span>
      <select name="${filter.name}">
        <option value="">${filter.all}</option>${values.map((value) => `
        <option value="${filterSlug(value)}">${escape(value)}</option>`).join('')}
      </select>
    </label>`).join('');
  const choices = filters.filter(({ filter }) => filter.kind === 'choices').map(({ filter, values }) => `
  <fieldset class="gallery-choices">
    <legend>${filter.label}</legend>
    <div class="chips">
      <label><input type="radio" name="${filter.name}" value="" checked><span>${filter.all}</span></label>${values.map((value) => `
      <label><input type="radio" name="${filter.name}" value="${filterSlug(value)}"><span>${escape(value)}</span></label>`).join('')}
    </div>
  </fieldset>`).join('');
  return `<div class="gallery-tools" role="search" aria-label="Samples" data-gallery-tools hidden>
  <div class="gallery-bar">
    <label class="gallery-search"><span class="visually-hidden">Search the samples</span><input type="search" name="q" placeholder="Search samples" autocomplete="off" spellcheck="false"></label>${menus}
  </div>${choices}
  <p class="gallery-count"><span role="status" data-gallery-count>${samples.length} samples</span> <button type="button" class="gallery-clear" data-gallery-clear hidden>Clear</button></p>
</div>
<p class="gallery-none" data-gallery-none hidden>No sample matches. <button type="button" class="gallery-clear" data-gallery-clear>Clear the search and filters</button></p>`;
}

/**
 * One card per sample, mixed across the categories as the app's home row shows them, as the
 * home's dagboard cards draw theirs: the whole card is one link that opens the sample, with
 * its picture on a tile, its title and its line, then what helps pick one, which ends it, each named
 * on hover: its category, its bricks' language and where its data comes from. The data's credit and
 * licence, which its terms ask for, are where the data shows: in the sample's own description, and
 * in the app's licences. Its title is an <h2>, under the page's <h1>. The card names its value of
 * each filter, as filterSlug writes it, space-separated, and, for the search, what it doesn't show:
 * its tags, uses and data's credit.
 */
export function gallery(samples: Sample[]): string {
  const cards = mixedSamples(samples).map((sample) => {
    const href = escape(`/samples/${encodeURIComponent(sample.file)}`);
    // An id has no space, which aria-labelledby would read as two
    const id = `sample-${sample.file.replace(/[^\w-]/g, '-')}`;
    const data = sampleData(sample);
    const facts = [['Category', sample.category], ['Language', sampleLanguage(sample)], ...(data === undefined ? [] : [['Data', data]])]
      .map(([label, value]) => `<li title="${label}">${escape(value!)}</li>`)
      .join('');
    const filters = GALLERY_FILTERS.map((filter) => ` data-${filter.name}="${(filter.of(sample) as readonly string[]).map(filterSlug).join(' ')}"`).join('');
    const search = [...sample.tags.filter((tag) => tag !== 'sample'), ...(sample.uses ?? []), ...sampleDataKinds(sample), sample.credit].join(' ');
    return `<li class="card" data-sample="${escape(sample.file)}"${filters} data-search="${escape(search)}">
  <a class="card-link" href="${href}" aria-labelledby="${id}" aria-describedby="${id}-line">
    <span class="card-tile"><img src="${escape(samplePicture(sample))}" alt="" width="240" height="100" loading="lazy"></span>
    <h2 id="${id}">${escape(sample.id)}</h2>
    <p class="card-line" id="${id}-line">${escape(sample.line)}</p>
    <ul class="facts">${facts}</ul>
  </a>
</li>`;
  });
  return `${galleryTools(samples)}\n<ul class="gallery">\n${cards.join('\n')}\n</ul>`;
}

/** The gallery's script, src/gallery.ts, which only its page loads, after its cards. */
export const GALLERY_SCRIPT = fileURLToPath(new URL('../src/gallery.ts', import.meta.url));

/**
 * The docs' menu, for the page at `page`, such as `/docs/bricks/`: the docs' index and each page of
 * DOCS, with the page itself marked as the current one.
 */
export function docsMenu(page: string): string {
  const links = [{ href: '/docs/', title: 'Docs' }, ...DOCS.map(({ path, title }) => ({ href: `/docs/${path}/`, title }))];
  const items = links.map(
    ({ href, title }) => `<li><a href="${href}"${href === page ? ' aria-current="page"' : ''}>${escape(title)}</a></li>`,
  );
  return `<nav class="docs-menu" aria-label="Docs">\n<ul>\n${items.join('\n')}\n</ul>\n</nav>`;
}

/**
 * The site's attributes for a link of the docs: another page at its `/docs/` path, a legal page at
 * its own, and the app's pages in the app, but for the app's path of a page the site has, the
 * gallery, which is the page's. A Settings section opens in the app at `/~?settings=<id>`, as the
 * link names it, and what no address opens, such as Make, at the app's home page.
 */
export const siteLink: LinkAttributes = (link) => {
  switch (link.kind) {
    case 'doc':
      return `href="/docs/${link.page === DOCS_HOME.path ? '' : `${link.page}/`}${link.hash}"`;
    case 'app': {
      const legal = /^\/legal\/([a-z-]+)$/.exec(link.path)?.[1];
      if (legal === undefined) return `href="${escape(link.path)}${isSitePath(`${link.path}/`) ? '/' : ''}"`;
      if (legal !== YOUR_DATA.path && !LEGAL.some(({ path }) => path === legal)) throw new Error(`no legal page ${link.path}`);
      return `href="/legal/${legal}/"`;
    }
    case 'action': {
      const section = /^settings\/([a-z-]+)$/.exec(link.action)?.[1];
      return section === undefined ? `href="${HOME_PATH}"` : `href="${HOME_PATH}?settings=${section}"`;
    }
    case 'out':
      return `href="${escape(link.href)}"`;
  }
};

/**
 * Each code block of a docs page, which scrolls sideways where its lines are wider than the page,
 * as on a phone, reachable by the keyboard and named for screen readers: Safari doesn't let
 * the keyboard into a scroller that can't take the focus.
 */
export const focusableCode = (html: string): string =>
  html.replace(/<pre(?=[\s>])/g, '<pre tabindex="0" role="group" aria-label="Code"');

/** The docs page at `page`, such as `/docs/bricks/`, from the app's file: its title and description, and its article, with the next page under it. */
export function docArticle(page: string): { title: string; description: string; article: string } {
  const path = /^\/docs\/(?:([a-z0-9-]+)\/)?$/.exec(page);
  const doc = path === null || path[1] === DOCS_HOME.path ? undefined : docPage(path[1]);
  if (doc === undefined) throw new Error(`no docs page for ${page}`);
  const { title, html: rendered } = renderDoc(readFileSync(join(APP_DOCS, `${doc.path}.html`), 'utf8'), siteLink);
  const html = focusableCode(rendered);
  const next = nextDoc(doc);
  const link = next === undefined ? 'Back to the <a href="/docs/">docs</a>' : `Next: <a href="/docs/${next.path}/">${escape(next.title)}</a>`;
  return {
    title: doc === DOCS_HOME ? 'dagboard.ai docs' : `${title} · dagboard.ai docs`,
    description: doc.description,
    article: `<article class="prose">\n${doc === DOCS_HOME ? '' : '<p class="eyebrow">Docs</p>\n'}<h1>${escape(title)}</h1>\n${html}\n<p class="next">${link}</p>\n</article>`,
  };
}

/**
 * The legal document for the page at `page`, such as `/legal/privacy/`, in a frame on a panel of
 * the site's colours, with a link that opens it.
 */
export function legalFrame(page: string): string {
  const legal = LEGAL.find(({ path }) => `/legal/${path}/` === page);
  if (!legal) throw new Error(`no legal document for ${page}`);
  const href = escape(legal.document);
  return `<div class="legal-document"><iframe class="legal-frame" title="${escape(legal.title)}" src="${href}"></iframe></div>
<p class="legal-link">If the document doesn't show, <a href="${href}">open it on Termly</a>.</p>`;
}

/** Links as `<a>` elements, one to a line, at the layout's indent. */
const links = (items: readonly { href: string; title: string }[], attributes = ''): string =>
  items.map(({ href, title }) => `<a href="${escape(href)}"${attributes}>${escape(title)}</a>`).join('\n        ');

/** The shared head: the stylesheet, the favicons, and the analytics script when the build counts page views. */
function siteHead(brand: (file: string) => string, analytics: boolean): string {
  const script = analytics ? `\n    <script type="module" src="${ANALYTICS_SCRIPT}"></script>` : '';
  return `<meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/site.css">
    <link rel="icon" href="${brand('favicon-light.ico')}" media="(prefers-color-scheme: dark)">
    <link rel="icon" href="${brand('favicon-dark.ico')}" media="(prefers-color-scheme: light)">${script}`;
}

/** The logo, light or dark with the system's scheme. */
const logo = (brand: (file: string) => string): string => `<picture>
          <source srcset="${brand('logo-dark.svg')}" media="(prefers-color-scheme: dark)">
          <img src="${brand('logo-light.svg')}" alt="dagboard.ai" width="126" height="25">
        </picture>`;

/** The header: the logo, NAV's links and Open the app. */
function siteHeader(brand: (file: string) => string): string {
  return `<header class="site-header">
      <a class="brand" href="${LANDING_PATH}">
        ${logo(brand)}
      </a>
      <nav aria-label="Site">
        ${links(NAV)}
        <a class="button" href="${HOME_PATH}">Open the app</a>
      </nav>
    </header>`;
}

/** The footer's links about dagboard.ai, after the legal pages: the press kit. */
export const ABOUT: readonly { href: string; title: string }[] = [PRESS_PAGE];

/** The footer of every page: the logo, the site's pages, the community's links, in a new tab, where there are any, and the legal pages and Your data. */
function siteFooter(brand: (file: string) => string): string {
  const lists = [
    { label: 'Product', items: [...NAV, ...ABOUT] },
    { label: 'Community', items: COMMUNITY, attributes: ' target="_blank" rel="noopener noreferrer"' },
    { label: 'Legal', items: FOOTER },
  ].filter(({ items }) => items.length > 0);
  const navs = lists.map(({ label, items, attributes }) => `<nav aria-label="${label}">
        <p>${label}</p>
        ${links(items, attributes)}
      </nav>`);
  return `<footer class="site-footer">
      <a class="brand" href="${LANDING_PATH}">
        ${logo(brand)}
      </a>
      ${navs.join('\n      ')}
    </footer>`;
}

/** The landing page's head: what every page has, with its own stylesheet, and first the script that sends a device that has opened the app to it. */
function landingHead(brand: (file: string) => string, analytics: boolean): string {
  return `<script>${RETURNING_SCRIPT}</script>
    ${siteHead(brand, analytics).replace('href="/site.css"', `href="${LANDING_STYLES}"`)}
    <script type="module" src="${LANDING_SCRIPT}"></script>`;
}

/** The landing page, `html`, with its head and the sections under its hero, which say what the app is to a visitor who scrolls. */
async function landing(html: string, brand: (file: string) => string, { analytics, samples }: { analytics: boolean; samples: Sample[] }): Promise<string> {
  const sections = await landingSections({
    app: HOME_PATH,
    samples: landingSamples(samples, (sample) => ({
      title: sample.id, line: sample.line, category: sample.category, language: sampleLanguage(sample), href: `/samples/${encodeURIComponent(sample.file)}`, picture: samplePicture(sample),
    })),
    sampleCount: samples.length,
  });
  const heroLinks = [
    ...heroSamples(samples).map((sample) => ({ href: `/samples/${encodeURIComponent(sample.file)}`, title: sample.id })),
    { href: '/samples/', title: 'All samples' },
  ].map(({ href, title }) => `<li><a href="${escape(href)}">${escape(title)}</a></li>`);
  return html
    .replace(/<head>/, () => `<head>\n    ${landingHead(brand, analytics)}`)
    .replace(/<ul data-hero-samples><\/ul>/, () => `<ul>\n${heroLinks.join('\n')}\n</ul>`)
    .replace(/<span data-logo><\/span>/, () => logo(brand))
    .replace(/<div data-landing><\/div>/, () => sections)
    .replace(/<\/body>/, () => `  ${siteFooter(brand)}\n  </body>`);
}

/** The page's head, header and footer around its <main>. Brand files are given as URLs. */
function layout(html: string, brand: (file: string) => string, analytics: boolean): string {
  if ((html.match(/<main[\s>]/g) ?? []).length !== 1) throw new Error('a page needs exactly one <main>');
  return html
    .replace(/<head>/, `<head>\n    ${siteHead(brand, analytics)}`)
    .replace(/<body>/, `<body>\n    ${siteHeader(brand)}`)
    .replace(/<\/body>/, `  ${siteFooter(brand)}\n  </body>`);
}

const ATTRIBUTE = /\s(href|src|srcset)="([^"]*)"/g;

/** The URLs in a link's attribute: a srcset's candidates, without their sizes, or the one URL of the others. */
const attributeUrls = (attribute: string, value: string): string[] =>
  attribute === 'srcset' ? value.split(',').map((candidate) => candidate.trim().split(/\s+/)[0]!) : [value];

/**
 * Why `url`, a link on `page`, is broken: it points at no file of `bundle`, or at no id in it. Undefined
 * for a link that resolves, a link out, and a path that `own` leaves to the app.
 */
function brokenLink(page: string, url: string, bundle: Record<string, string>, own: (path: string) => boolean): string | undefined {
  // Links out, such as to the app, are the tests' to check
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(url)) return undefined;
  const target = new URL(url, `https://site.invalid/${page}`);
  const path = decodeURIComponent(target.pathname).slice(1);
  if (!own(`/${path}`)) return undefined;
  const file = path === '' || path.endsWith('/') ? `${path}index.html` : path;
  const id = decodeURIComponent(target.hash.slice(1));
  if (!(file in bundle)) {
    const name = file.slice(file.lastIndexOf('/') + 1);
    return `${page}: ${url}${name.includes('.') ? '' : ' (a page ends in /)'}`;
  }
  // #top is every page's start, as browsers have it, with or without an element of that id
  if (id && id !== 'top' && !bundle[file]!.includes(`id="${id}"`)) return `${page}: ${url} (no element with that id)`;
  return undefined;
}

/**
 * The internal links of the built pages that point at no file, or at no id in it. `bundle` has
 * every file of the build by its name, with each page's HTML. With `own`, a link to a path that it
 * doesn't take, from the root with its `/`, is the app's, beside the pages in its release.
 */
export function brokenLinks(bundle: Record<string, string>, own: (path: string) => boolean = isSitePath): string[] {
  const broken: string[] = [];
  for (const [page, html] of Object.entries(bundle)) {
    if (!page.endsWith('.html')) continue;
    for (const [, attribute, value] of html.matchAll(ATTRIBUTE)) {
      for (const url of attributeUrls(attribute!, value!)) {
        const why = brokenLink(page, url, bundle, own);
        if (why !== undefined) broken.push(why);
      }
    }
  }
  return broken;
}

/**
 * The placeholders left in the built pages, as `<page>: <name>`, by page name and then in each
 * page's order, since the bundle's order changes from one build to the next.
 */
export function placeholders(bundle: Record<string, string>): string[] {
  return Object.entries(bundle)
    .filter(([page]) => page.endsWith('.html'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([page, html]) => [...html.matchAll(/\sdata-placeholder="([^"]*)"/g)].map(([, name]) => `${page}: ${name}`));
}

/**
 * The sitemap of the app at `app`, whose pages are `pages`, each by its file in the build, such as
 * `docs/bricks/index.html`: the landing page, then each page at its folder's URL, in order. It gives
 * no dates, since a build doesn't know when a page's text last changed.
 */
export function sitemap(app: string, pages: readonly string[]): string {
  const base = appUrl(app);
  const urls = [...new Set([base.href, ...pages.map((page) => new URL(page.replace(/(^|\/)index\.html$/, '$1'), base).href).sort()])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${escape(url)}</loc></url>`).join('\n')}
</urlset>
`;
}

/** robots.txt for the app at `app`: every path is allowed, and the sitemap is named. */
export const robots = (app: string): string => `User-agent: *
Allow: /

Sitemap: ${new URL(SITEMAP_FILE, appUrl(app)).href}
`;

/** Every file of the bundle by its name, with each page's HTML, and nothing for the others. */
function texts(bundle: Rollup.OutputBundle): Record<string, string> {
  return Object.fromEntries(
    Object.values(bundle).map((file) => [
      file.fileName,
      file.type === 'asset' && file.fileName.endsWith('.html') && typeof file.source === 'string' ? file.source : '',
    ]),
  );
}

export function pages({ app, samples = SAMPLES, analytics = false, privacy = PRIVACY_EMAIL, press = PRESS }: PagesOptions): Plugin {
  const host = appUrl(app).host;
  const email = privacyEmail(privacy);
  let command: 'build' | 'serve';
  let mode: string;
  return {
    name: 'site-pages',
    // So generateBundle sees the pages that Vite's HTML plugin emits
    enforce: 'post',
    configResolved(config) {
      command = config.command;
      mode = config.mode;
    },
    // The press kit's logos at their names in press/, from the app's brand files
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const logo = PRESS_LOGOS.find(({ name }) => req.url?.split('?')[0] === `/${PRESS_FOLDER}${name}`);
        if (logo === undefined) return next();
        res.setHeader('Content-Type', logo.source.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
        createReadStream(join(BRAND, logo.source)).pipe(res);
      });
    },
    transformIndexHtml: {
      // Before Vite's own processing, so it hashes the stylesheet and brand files the layout names
      order: 'pre',
      async handler(html, { filename, path }) {
        // A file outside the pages' folder, by its path from the page in a build, or through Vite's /@fs/ in dev
        const local = (path: string) => (command === 'build' ? relative(dirname(filename), path).replaceAll('\\', '/') : `/@fs${path}`);
        const brand = (file: string) => local(join(BRAND, file));
        const page = path.replace(/index\.html$/, '');
        const doc = html.includes('<article data-doc></article>') ? docArticle(page) : undefined;
        const laidOut = path === `/${LANDING_FILE}` ? await landing(html, brand, { analytics, samples }) : layout(html, brand, analytics);
        return laidOut
          .replace(/<article data-doc><\/article>/, () => doc!.article)
          .replace(/%DOC_TITLE%/, () => escape(doc!.title))
          .replace(/%DOC_DESCRIPTION%/, () => escape(doc!.description))
          .replace(/<div data-gallery><\/div>/, () => `${gallery(samples)}\n<script type="module" src="${local(GALLERY_SCRIPT)}"></script>`)
          .replace(/<nav data-docs><\/nav>/, docsMenu(page))
          .replace(/<div data-legal><\/div>/, () => legalFrame(page))
          .replace(/<table data-press-facts><\/table>/, () => pressFacts({ samples: samples.length, host, repo: APP_CONFIG.githubUrl }))
          .replace(/<div data-press-logos><\/div>/, () => pressLogos(brand))
          .replace(/<div data-press-screenshots><\/div>/, () => pressScreenshots(press.screenshots))
          .replace(/<div data-press-contact><\/div>/, () => pressContact(press.contact, COMMUNITY))
          .replaceAll('%APP_URL%', HOME_PATH)
          .replaceAll('%APP_HOST%', escape(host))
          .replaceAll('%PRIVACY_EMAIL%', escape(email));
      },
    },
    buildStart() {
      if (command !== 'build') return;
      for (const logo of PRESS_LOGOS) {
        this.emitFile({ type: 'asset', fileName: `${PRESS_FOLDER}${logo.name}`, source: readFileSync(join(BRAND, logo.source)) });
      }
    },
    generateBundle(_, bundle) {
      const files = texts(bundle);
      const broken = brokenLinks(files);
      if (broken.length > 0) this.error(`broken links:\n  ${broken.join('\n  ')}`);
      this.emitFile({ type: 'asset', fileName: SITEMAP_FILE, source: sitemap(app, Object.keys(files).filter((file) => file.endsWith('.html'))) });
      this.emitFile({ type: 'asset', fileName: ROBOTS_FILE, source: robots(app) });
      const left = placeholders(files);
      if (left.length === 0) return;
      const list = `${left.length} placeholder(s) to fill:\n  ${left.join('\n  ')}`;
      if (mode === RELEASE_MODE) this.error(`the release build has ${list}`);
      this.warn(list);
    },
  };
}
