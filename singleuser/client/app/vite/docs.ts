// The app's docs, from the HTML fragments in src/docs/, made into modules when the app
// builds, so each page loads on its own. A page's <h1> is its title, which the page shows above the
// rest; its <h2> and <h3> headings get ids from their text, or keep the ones they have, for links to
// them and for Spotlight. The dagboard.ai site renders the same files with renderDoc, with its own
// links.
//
// A link in a page is one of:
// - another page, by its file, such as `bricks.html` or `assistant.html#where-the-key-is-kept`;
// - a page of the app, by its path, such as `/samples` or `/legal/privacy`;
// - something the app opens, such as `app:make` or `app:settings/widgets`;
// - anywhere else, by its URL.
//
// The plugin makes each `src/docs/<page>.html?doc` a module whose default export is the page,
// { title, headings, html }, and `<page>.html?headings` one of its title and headings only.
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import type { DocHeading, RenderedDoc } from '../src/docs/pages.ts';

/** What a link of a page names. */
type DocLink =
  | { kind: 'doc'; page: string; hash: string }
  | { kind: 'app'; path: string }
  | { kind: 'action'; action: string }
  | { kind: 'out'; href: string };

/** What a link of a page names, from its href. */
export function docLink(href: string): DocLink {
  const doc = /^([a-z0-9-]+)\.html(#[a-z0-9-]+)?$/.exec(href);
  if (doc) return { kind: 'doc', page: doc[1]!, hash: doc[2] ?? '' };
  if (href.startsWith('app:')) return { kind: 'action', action: href.slice('app:'.length) };
  if (href.startsWith('/') && !href.startsWith('//')) return { kind: 'app', path: href };
  if (/^https?:\/\//.test(href)) return { kind: 'out', href };
  throw new Error(`a docs link names a page by its file (bricks.html), the app's by its path (/samples), an action (app:make) or a URL: ${href}`);
}

/** A link's attributes, as HTML: its href and any others. */
export type LinkAttributes = (link: DocLink) => string;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** The text of some HTML: its tags dropped and its entities decoded. */
const textOf = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d+)|([a-z]+));/g, (entity, code: string | undefined, name: string | undefined) =>
      code !== undefined ? String.fromCodePoint(Number(code)) : (ENTITIES[name!] ?? entity),
    )
    .replace(/\s+/g, ' ')
    .trim();

/** A heading's id: its text, lowercased, with dashes between its words. */
const headingId = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page in `html`, a fragment that starts with its <h1>, with each link's attributes from `attributes`. */
export function renderDoc(html: string, attributes: LinkAttributes): RenderedDoc {
  const title = /^\s*<h1>([\s\S]*?)<\/h1>/.exec(html);
  if (!title) throw new Error('a docs page starts with its title, as an <h1>');
  let body = html.slice(title[0].length);
  if (/<h1[\s>]/.test(body)) throw new Error(`a docs page has one <h1>, its title: ${textOf(title[1]!)}`);
  const other = /<h([4-6])[\s>]/.exec(body);
  if (other) throw new Error(`a docs page has <h2> and <h3> headings only, not <h${other[1]}>`);

  const headings: DocHeading[] = [];
  body = body.replace(/<h([23])(?: id="([a-z0-9-]+)")?>([\s\S]*?)<\/h\1>/g, (_, depth: string, given: string | undefined, inner: string) => {
    const text = textOf(inner);
    const id = given ?? headingId(text);
    if (headings.some((heading) => heading.id === id)) throw new Error(`two headings of a docs page have the id ${id}`);
    headings.push({ depth: Number(depth), text, id });
    return `<h${depth} id="${id}">${inner}</h${depth}>`;
  });
  const unplaced = /<h[23](?! id="[a-z0-9-]+">)[^>]*>/.exec(body);
  if (unplaced) throw new Error(`a docs heading has an id of lowercase words and dashes, or none: ${unplaced[0]}`);

  body = body.replace(/<a\b([^>]*)>/g, (tag, rest: string) => {
    const href = /^ href="([^"]*)"$/.exec(rest);
    if (!href) throw new Error(`a docs link has an href and nothing else: ${tag}`);
    return `<a ${attributes(docLink(href[1]!))}>`;
  });
  return { title: textOf(title[1]!), headings, html: body.trim() + '\n' };
}

/** The app's attributes for a link: in-app ones, which the docs page opens itself, carry `data-to` or `data-action`. */
export function appLink(base: string): LinkAttributes {
  return (link) => {
    switch (link.kind) {
      case 'doc': {
        const to = `/docs${link.page === 'index' ? '' : `/${link.page}`}${link.hash}`;
        return `href="${escapeHtml(`${base}${to.slice(1)}`)}" data-to="${escapeHtml(to)}"`;
      }
      case 'app':
        return `href="${escapeHtml(`${base}${link.path.slice(1)}`)}" data-to="${escapeHtml(link.path)}"`;
      case 'action':
        return `href="#" data-action="${escapeHtml(link.action)}"`;
      case 'out':
        return `href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer"`;
    }
  };
}

/**
 * The docs' files as modules: `src/docs/<page>.html?doc` for the page and `?headings` for its title
 * and headings only. The query keeps Vite from taking the file for an HTML entry.
 */
export function docs(): Plugin {
  let base = '/';
  return {
    name: 'docs',
    enforce: 'pre',
    configResolved(config) {
      base = config.base;
    },
    load(id) {
      const match = /^(.*\/src\/docs\/[a-z0-9-]+\.html)\?(doc|headings)$/.exec(id);
      if (!match) return null;
      const [, file, part] = match;
      this.addWatchFile(file!);
      const { title, headings, html } = renderDoc(readFileSync(file!, 'utf8'), appLink(base));
      return part === 'headings'
        ? `export default ${JSON.stringify({ title, headings })};`
        : `export default ${JSON.stringify({ title, headings, html })};`;
    },
  };
}
