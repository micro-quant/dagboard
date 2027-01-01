// The press kit's page, /press/, which the footer links: the parts that the pages plugin fills from
// what the app's own files say and from PRESS, the kit's config, which a person fills in.
//
// The facts come from the app's and the libraries' own files: the samples' count is the gallery's,
// and the source's link is the app's config's public repo, so the page states nothing that the code
// doesn't. The logos are the app's brand files, which the build copies to /press/ under names that
// say what they are, for downloading. Screenshots and the press contact show only once PRESS has
// them, so the page never shows an empty slot: without a contact, it sends the press to the
// community's links.
import { LANDING_PATH } from '../../client/app/src/home-path.ts';
import { escape } from './html.ts';

/** A screenshot of the press kit: a file in src/press/, with its alternative text and its caption. */
export interface PressScreenshot {
  /** The file's name in src/press/, such as `welcome.png`, which the build hashes into the site's files. */
  file: string;
  /** What it shows, for those who can't see it. */
  alt: string;
  /** The line under it. */
  caption: string;
}

/** What a person fills in for the press kit. */
export interface PressKit {
  /** The address for press questions. Without it, the page sends the press to the community's links. */
  contact?: string;
  /** The screenshots, in their order. Without any, the page has no Screenshots section. */
  screenshots: readonly PressScreenshot[];
}

/** The press kit's config. */
export const PRESS: PressKit = {
  screenshots: [],
};

/** The page, which the footer links. */
export const PRESS_PAGE = { href: '/press/', title: 'Press' } as const;

/** Where the logos to download go in the build: the page's own folder. */
export const PRESS_FOLDER = 'press/';

/** The logos the page offers to download: each brand file of the app's, its name there, and how it's shown. */
export const PRESS_LOGOS = [
  { source: 'logo-light.svg', name: 'dagboard-logo-light.svg', title: 'Logo, for light backgrounds', format: 'SVG', tile: 'light' },
  { source: 'logo-dark.svg', name: 'dagboard-logo-dark.svg', title: 'Logo, for dark backgrounds', format: 'SVG', tile: 'dark' },
  { source: 'icon-512.png', name: 'dagboard-icon-512.png', title: 'App icon', format: 'PNG, 512 × 512 px', tile: 'light' },
] as const;

/** What the fact sheet reads from the build. */
export interface PressFacts {
  /** How many samples the gallery has. */
  samples: number;
  /** The app's host, such as dagboard.ai. */
  host: string;
  /** The public repo, from the app's config, if any. */
  repo?: string;
}

/** The fact sheet, as a table of rows, each a fact's name and its HTML. */
export function pressFacts({ samples, host, repo }: PressFacts): string {
  const rows: [string, string][] = [
    ['Name', 'dagboard.ai'],
    ['What it is', 'A web app for building data apps, called dagboards, by assembling code bricks'],
    ['Where it runs', 'In the browser, with nothing to install: fully in Chromium-based browsers, such as Chrome and Edge, and its core in Safari and Firefox'],
    ['Bricks', 'Python functions, run in the page with Pyodide, and R functions, run with webR'],
    ['Samples', `<a href="/samples/">${samples} sample ${samples === 1 ? 'dagboard' : 'dagboards'}</a>, each opening in the app with its results`],
    ['The assistant', "Builds a dagboard from a description, a notebook, a Python script or a spreadsheet, with the user's own key from the AI provider they pick"],
    ['Account', 'None needed to use the app; signing in is optional, for subscribers'],
    ['Where the work is kept', "In the browser's storage, until the user exports it or keeps it in a folder or a Git repo they pick"],
    ['Licence', 'Open source: the source is under the Apache License 2.0, and the logos are microQuant\'s artwork, outside that licence'],
    ...(repo === undefined ? [] : [['Source', `<a href="${escape(repo)}">${escape(repo.replace(/^https:\/\//, ''))}</a>`] as [string, string]]),
    ['Made by', 'microQuant'],
    ['Website', `<a href="${LANDING_PATH}">${escape(host)}</a>`],
  ];
  const body = rows.map(([name, value]) => `<tr><th scope="row">${escape(name)}</th><td>${value}</td></tr>`).join('\n');
  return `<table class="press-facts">\n<tbody>\n${body}\n</tbody>\n</table>`;
}

/** The logos, each on a tile of its background with its link to download it. `brand` gives a brand file's URL for its picture. */
export function pressLogos(brand: (file: string) => string): string {
  const items = PRESS_LOGOS.map(
    (logo) => `<li class="press-logo">
  <span class="press-logo-tile ${logo.tile}"><img src="${escape(brand(logo.source))}" alt=""></span>
  <a href="/${PRESS_FOLDER}${logo.name}" download="${logo.name}">${escape(logo.title)}</a>
  <span class="press-logo-format">${escape(logo.format)}</span>
</li>`,
  );
  return `<ul class="press-logos">\n${items.join('\n')}\n</ul>`;
}

/** The Screenshots section, with each screenshot at its full size, or nothing without any. */
export function pressScreenshots(screenshots: readonly PressScreenshot[]): string {
  if (screenshots.length === 0) return '';
  const figures = screenshots.map(
    ({ file, alt, caption }) => `<figure class="press-shot">
  <img src="./${escape(file)}" alt="${escape(alt)}" loading="lazy">
  <figcaption>${escape(caption)}</figcaption>
</figure>`,
  );
  return `<h2 id="screenshots">Screenshots</h2>\n<div class="press-shots">\n${figures.join('\n')}\n</div>`;
}

/** The press contact: its address, or else the community's links, or nothing without either. */
export function pressContact(contact: string | undefined, community: readonly { href: string; title: string }[]): string {
  if (contact !== undefined) {
    if (!/^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(contact)) throw new Error(`the press contact must be an email address, not ${contact}`);
    return `<p>For press questions, email <a href="mailto:${escape(contact)}">${escape(contact)}</a>.</p>`;
  }
  if (community.length === 0) return '';
  const links = community.map(({ href, title }) => `<a href="${escape(href)}">${escape(title)}</a>`);
  const list = links.length === 1 ? links[0]! : `${links.slice(0, -1).join(', ')} or ${links.at(-1)!}`;
  return `<p>For press questions, reach the team on ${list}.</p>`;
}
