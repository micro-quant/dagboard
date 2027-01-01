// @vitest-environment jsdom
// The sidebar: on every page in place of the header, with a dagboard's and a brick's
// opening with the rail, and hidden by the dagboard's full view; the record of the dagboards
// and bricks opened, its order and its limit; the recent ones it lists, with their empty states, the
// open one highlighted and the missing ones dropped, each kind's Show all, which opens Search at that kind, and the Link
// Bricks' own group; the starred dagboards' Favorites above them, in the sidebar and the
// rail, as Settings → Home's Both has them; the favorites and the recent ones by kind,
// mixed by default, and in each of its other modes, with each row's star, which a source the app
// can't read now keeps; its top, with
// Make and Search, whose spotlight speaks of dagboards; its foot with Learn more, Set up AI until an
// AI is set up, and Settings; the rail it collapses to, the left drawer's rail, which starts
// with the app's symbol, a link to the home, and which the
// device remembers for a dagboard's and a brick's pages apart from the others, and which takes the
// place of closed, as the sidebar has no close button; and the sheet that the phone's header
// opens and its collapse button closes. one-menu.test.tsx has what the header's main menu had, and
// make.test.tsx Make's dialog.
import { spotlight } from '@mantine/spotlight';
import { act } from 'react';
import { saveHomeSettings, type HomeSettings } from '@microquant/app-shell/home/settings.ts';
import { RAIL_WIDTH, SIDEBAR_WIDTH } from '@microquant/app-shell/sidebar/rail.ts';
import { learnMoreItems } from '@microquant/app-shell/sidebar/LearnMore.tsx';
import { RECENT_KEY, readRecent, recentKey, recordOpened } from '@microquant/app-shell/sidebar/recent.ts';
import { ROOT_ORG } from '@microquant/contracts/names';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { AddSourceRequest } from '@microquant/contracts/sources';
import type { LocatedSource, SourceConnection, SourceDriver, SourceRecord } from '@microquant/monoserver/sources';
import { ObjectStore } from '@microquant/monoserver/store';
import { IDBFactory } from 'fake-indexeddb';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_MARK, APP_SYMBOL } from '../src/brand-mark.ts';
import { appLearnMore } from '../src/learn-more.ts';
import { useLeftDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { MQ_ICONS } from '@microquant/ui-kit/core/icons/brick-icons.ts';
import { click, closeApp, eventually, find, giveSourceDrivers, openApp, store, typeInto, type OpenApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const KEY = 'sk-ant-api03-sidebar-test-key-0123456789';
// Where backend-worker keeps it
const STORED = 'microquant.assistant.key';

const sidebar = () => document.querySelector<HTMLElement>('[data-testid="sidebar"]');
const rail = () => document.querySelector<HTMLElement>('[data-testid="sidebar-rail"]');
const header = () => document.querySelector<HTMLElement>('.mantine-AppShell-header');
const hrefOf = (element: Element) => element.getAttribute('href')?.split('?')[0];
/** What the svg of one of microQuant's own icons holds, as the DOM writes it. */
const svgBody = (name: keyof typeof MQ_ICONS.icons) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.innerHTML = MQ_ICONS.icons[name].body;
  return svg.innerHTML;
};
// The width AppShell's styles draw it at on a wide screen, in pixels
const navbarWidth = () => {
  const styles = [...document.querySelectorAll('style')].map((style) => style.textContent ?? '').join('\n');
  const rem = /--app-shell-navbar-width:\s*calc\(([\d.]+)rem/.exec(styles)?.[1];
  return rem === undefined ? undefined : Number(rem) * 16;
};
// AppShell's styles collapse it on a wide screen
const navbarHidden = () =>
  [...document.querySelectorAll('style')].some((style) => /--app-shell-navbar-offset:\s*0px !important/.test(style.textContent ?? ''));

/** The sidebar's link or button whose name, or else text, starts with `label`. */
const row = (label: string) =>
  eventually(() => {
    const found = [...(sidebar()?.querySelectorAll<HTMLElement>('a, button') ?? [])].find((element) =>
      (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().startsWith(label),
    );
    expect(found, label).toBeDefined();
    return found!;
  });

/** The links of a group of recent ones, by their names, newest first. */
const group = (title: string) => {
  const section = sidebar()?.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
  // Its rows
  const links = [...(section?.querySelectorAll<HTMLElement>('a.mantine-NavLink-root') ?? [])];
  return { links, names: links.map((link) => link.querySelector('.mantine-NavLink-label')?.textContent), text: section?.textContent ?? '' };
};

/** Saves dagboards with these ids to the workspace's private bucket. */
async function saveDagboards(app: OpenApp, ids: string[]) {
  for (const id of ids) {
    await app.backend.dagboardRepository.put({ org: '_root', bucket: '_private', id }, DAGBOARD, { singleValue: { description: id } });
  }
}

/** Saves a brick of the user's, as the brick page's Save does once Python has read it: a Link Brick with `kind`. */
async function saveBrick(name: string, kind = '') {
  await store.save({
    type: 'mq.faasd.FunctionInfo',
    id: name,
    object: {
      '@type': 'mq.faasd.FunctionInfo',
      metadata: { doc: `The ${name} brick`, kind },
      code: 'def handle(x: float = 2) -> float:\n    return x * 21\n',
    },
  });
}

describe('where it shows', () => {
  // One test for each page, each on a workspace of its own, so that no test opens them all
  describe("takes the header's place on every page", () => {
    it('open on the home', async () => {
      await openApp('/~');
      await find('[data-testid="sidebar"]');
      expect(header()).toBeNull();
      expect(useLayoutStore.getState()).toMatchObject({ header: false, navbarWidth: SIDEBAR_WIDTH, navbarRailWidth: RAIL_WIDTH });
      expect(navbarWidth()).toBe(SIDEBAR_WIDTH);
    });

    it("open on the list, with the list's filter, which the header has, on the page", async () => {
      await saveDagboards(await openApp('/~'), ['prices']);

      await openApp('/dagboards');
      await find('.dashboard-card');
      expect(sidebar()).not.toBeNull();
      expect(header()).toBeNull();
      await find('[aria-label="Open data processing controls"]');
    });

    it('open on About', async () => {
      await openApp('/about');
      await find('[data-testid="sidebar"]');
      expect(header()).toBeNull();
    });

    it("as the rail on a dagboard's, which keeps its width, and whose toolbar ends with the header's assistant, and no main menu", async () => {
      await saveDagboards(await openApp('/~'), ['prices']);

      await openApp('/dagboards/prices');
      await find('[data-testid="sidebar-rail"]');
      expect(sidebar()).toBeNull();
      expect(header()).toBeNull();
      expect(navbarWidth()).toBe(RAIL_WIDTH);
      const toolbar = await find("[data-tour='dagboard-toolbar']");
      expect([...toolbar.querySelectorAll('button')].at(-1)!.getAttribute('aria-label')).toBe('Open AI assistant');
      expect(toolbar.querySelector('[aria-label="Open main menu"]')).toBeNull();
      expect(toolbar.querySelector('[aria-label="Open the menu"]')).toBeNull();
    });

    // Its top bar, with its name, is ui-core's (MainLayout.test.tsx)
    it("as the rail on a brick's", async () => {
      await saveBrick('times21');

      await openApp('/bricks/times21');
      await find('[data-testid="sidebar-rail"]');
      expect(header()).toBeNull();
    });
  });

  it("is hidden by the dagboard's full view", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await openApp('/dagboards/prices?layout=xl');
    await find('[data-testid="sidebar-rail"]');
    expect(navbarHidden()).toBe(false);

    await click(await find('[data-tour="dagboard-toolbar-full-screen"]'));
    await eventually(() => expect(navbarHidden()).toBe(true));
    // Its toggle stays, at the toolbar's start, and opens it there
    const toolbar = await find("[data-tour='dagboard-toolbar']");
    expect(toolbar.querySelector('button')!.getAttribute('aria-label')).toBe('Open the menu');
    await click(toolbar.querySelector('button')!);
    await eventually(() => expect(navbarHidden()).toBe(false));
    expect(toolbar.querySelector('[aria-label="Open the menu"]')).toBeNull();
    await click(await find('[data-tour="dagboard-toolbar-full-screen"]'));
    await click(await find('[data-tour="dagboard-toolbar-full-screen"]'));
    await eventually(() => expect(navbarHidden()).toBe(true));
    await click(await find('[data-tour="dagboard-toolbar-full-screen"]'));
    await eventually(() => expect(navbarHidden()).toBe(false));
  });

  it('has the logo, which goes home, Make, which opens its dialog, Search, which opens the spotlight, and no Sign in', async () => {
    await openApp('/~');
    const top = await find('[data-testid="sidebar"]');
    expect(hrefOf(await find('[data-testid="sidebar"] a[aria-label="Home"]'))).toBe('/~');
    const make = await row('Make');
    expect(make.tagName).toBe('BUTTON');
    await click(make);
    await find('.mantine-Modal-title', 'Make a…');
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(document.querySelector('.mantine-Modal-title')).toBeNull());
    expect(top.textContent).not.toMatch(/Sign in|Register|New dagboard/);

    const search = await row('Search');
    // Its keys show only in Learn more's Keyboard shortcuts
    expect(search.textContent).toBe('Search');
    await click(search);
    await find('input[placeholder="Search..."]');
    expect(useLayoutStore.getState().spotlightSearchType).toBeNull();
  });
});

describe('the spotlight', () => {
  it('speaks of dagboards, hides a group with none until a search, says "No matches" for a search with none, and "None yet" for a group with none', async () => {
    await openApp('/~');
    await click(await row('Search'));
    const input = await find<HTMLInputElement>('input[placeholder="Search..."]');
    const content = () => document.querySelector('.mantine-Spotlight-content')!;
    const empties = () => [...content().querySelectorAll('.mantine-Spotlight-empty')].map((it) => it.textContent);
    await find('[data-testid="spotlight-edition-actions"]');
    // The workspace has no dagboards or bricks yet, and Make… creates them
    expect(content().querySelector('[data-testid="spotlight-category"]')).toBeNull();

    await typeInto(input, 'nothing like it');
    await eventually(() => expect(content().textContent).toContain('Dagboards'));
    expect(content().textContent).not.toContain('Dashboards');
    await eventually(() => expect(empties()).toContain('No matches'));

    await click(await find('.mantine-Spotlight-content button[data-category="dashboards"]'));
    await typeInto(input, '');
    await eventually(() => expect(empties()).toEqual(['None yet']));
  });
});

describe('the record of what was opened', () => {
  it('keeps the ids newest first, an id opened again first, and at most 10 of each', () => {
    for (let i = 1; i <= 12; i++) {
      recordOpened(ROOT_ORG, 'dagboards', `_private/d${i}`);
    }
    recordOpened(ROOT_ORG, 'bricks', '_private/a');
    recordOpened(ROOT_ORG, 'bricks', '_private/b');
    recordOpened(ROOT_ORG, 'bricks', '_private/a');

    expect(readRecent(ROOT_ORG)).toEqual({
      dagboards: ['d12', 'd11', 'd10', 'd9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3'].map((id) => `_private/${id}`),
      bricks: ['_private/a', '_private/b'],
    });
    // In the app's localStorage, so per browser
    expect(JSON.parse(localStorage.getItem(recentKey(ROOT_ORG))!)).toEqual(readRecent(ROOT_ORG));
  });

  it("reads a record it can't as none", () => {
    localStorage.setItem(RECENT_KEY, '{"dagboards": "not a list", "bricks": [1, "_private/a"]}');
    expect(readRecent(ROOT_ORG)).toEqual({ dagboards: [], bricks: ['_private/a'] });
    localStorage.setItem(RECENT_KEY, 'not JSON');
    expect(readRecent(ROOT_ORG)).toEqual({ dagboards: [], bricks: [] });
  });

  it("gets a dagboard's and a brick's page as they open, and not a new one's", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await saveBrick('times21');

    await openApp('/dagboards/prices');
    await eventually(() => expect(readRecent(ROOT_ORG).dagboards).toEqual(['_private/prices']));
    await openApp('/dagboards/_new');
    await openApp('/bricks/times21');
    await eventually(() => expect(readRecent(ROOT_ORG).bricks).toEqual(['_private/times21']));
    await openApp('/bricks/_new');
    // Long enough for a new one's page to have recorded it
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(readRecent(ROOT_ORG)).toEqual({ dagboards: ['_private/prices'], bricks: ['_private/times21'] });
  });
});

describe('the recent dagboards and bricks, separate from the favorites', () => {
  beforeEach(() => saveHomeSettings({ sidebarLists: 'separate' }));

  it('say none yet on a new workspace', async () => {
    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').text).toContain('None yet.'));
    await eventually(() => expect(group('Recent bricks').text).toContain('None yet.'));
    expect(group('Recent dagboards').names).toEqual([]);
  });

  it('list the 5 opened last, newest first, and drop the ones that no longer exist', async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']);
    await saveBrick('times21');
    for (const id of ['d1', 'gone', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']) {
      recordOpened(ROOT_ORG, 'dagboards', `_private/${id}`);
    }
    recordOpened(ROOT_ORG, 'bricks', '_private/deleted');
    recordOpened(ROOT_ORG, 'bricks', '_private/times21');
    closeApp();

    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['d7', 'd6', 'd5', 'd4', 'd3']));
    expect(hrefOf(group('Recent dagboards').links[0]!)).toBe('/dagboards/d7');
    await eventually(() => expect(group('Recent bricks').names).toEqual(['times21']));
    // The brick opens in the same tab
    const brick = group('Recent bricks').links[0]!;
    expect(hrefOf(brick)).toBe('/bricks/times21');
    expect(brick.getAttribute('target')).toBeNull();
    await eventually(() =>
      expect(readRecent(ROOT_ORG)).toEqual({
        dagboards: ['d7', 'd6', 'd5', 'd4', 'd3', 'd2', 'd1'].map((id) => `_private/${id}`),
        bricks: ['_private/times21'],
      }),
    );
  });

  it('show the full name on hover, which a long one\'s row cuts', async () => {
    const long = 'Quarterly revenue by region and product line versus forecast';
    const app = await openApp('/~');
    await saveDagboards(app, [long]);
    recordOpened(ROOT_ORG, 'dagboards', `_private/${long}`);
    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').names).toEqual([long]));
    expect(group('Recent dagboards').links[0]!.getAttribute('title')).toBe(long);
  });

  it('highlight the open one', async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices', 'rates']);
    recordOpened(ROOT_ORG, 'dagboards', '_private/prices');
    recordOpened(ROOT_ORG, 'dagboards', '_private/rates');
    // Expanded on a dagboard's page
    localStorage.setItem('drawer-left-state.dagboards', 'open');
    await openApp('/dagboards/prices');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['prices', 'rates']));
    const [prices, rates] = group('Recent dagboards').links;
    expect(prices!.getAttribute('aria-current')).toBe('page');
    expect(prices!.hasAttribute('data-active')).toBe(true);
    expect(rates!.getAttribute('aria-current')).toBeNull();
  });

  it('highlight the open one whose title its link encodes', async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['Sales #A', '50% off']);
    recordOpened(ROOT_ORG, 'dagboards', '_private/Sales #A');
    recordOpened(ROOT_ORG, 'dagboards', '_private/50% off');
    localStorage.setItem('drawer-left-state.dagboards', 'open');
    await openApp('/dagboards/Sales%20%23A');
    // The open one is the latest opened
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['Sales #A', '50% off']));
    const [sales, off] = group('Recent dagboards').links;
    expect(hrefOf(sales!)).toBe('/dagboards/Sales%20%23A');
    expect(hrefOf(off!)).toBe('/dagboards/50%25%20off');
    expect(sales!.getAttribute('aria-current')).toBe('page');
    expect(off!.getAttribute('aria-current')).toBeNull();
  });

  it('have no +, and Show all beside the label, which opens Search at the Logic Bricks', async () => {
    await openApp('/~');
    await saveBrick('times21');
    recordOpened(ROOT_ORG, 'bricks', '_private/times21');
    await openApp('/~');
    await eventually(() => expect(group('Recent bricks').names).toEqual(['times21']));
    const section = sidebar()!.querySelector('section[aria-label="Recent bricks"]')!;
    expect(section.querySelector('[aria-label="New brick"]')).toBeNull();
    expect(sidebar()!.querySelector('a[href^="/bricks/_new"]')).toBeNull();
    // Show all, then the bricks, each with its star
    expect([...section.querySelectorAll('a, button')].map((row) => row.getAttribute('aria-label') ?? row.textContent)).toEqual([
      'Show all bricks', 'times21', 'Add times21 to favorites',
    ]);
    const showAll = section.querySelector<HTMLElement>('[aria-label="Show all bricks"]')!;
    expect(showAll.textContent).toBe('Show all');
    await click(showAll);
    await find('input[placeholder="Search..."]');
    expect(useLayoutStore.getState().spotlightSearchType).toBe('functions');
    await eventually(() =>
      expect([...document.querySelectorAll('[data-testid="spotlight-category"]')].map((it) => it.getAttribute('data-category'))).toEqual(['functions']),
    );
    act(() => spotlight.close());
  });

  it('list the Link Bricks in a group of their own, each with a link, in the sidebar and the rail', async () => {
    await openApp('/~');
    await saveBrick('times21');
    await saveBrick('ecb_rates', 'link');
    recordOpened(ROOT_ORG, 'bricks', '_private/times21');
    recordOpened(ROOT_ORG, 'bricks', '_private/ecb_rates');
    await openApp('/~');
    await eventually(() => expect(group('Recent Link Bricks').names).toEqual(['ecb_rates']));
    expect(group('Recent bricks').names).toEqual(['times21']);
    expect(hrefOf(group('Recent Link Bricks').links[0]!)).toBe('/bricks/ecb_rates');
    // Each kind's brick before its name
    expect(group('Recent Link Bricks').links[0]!.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('link-brick'));
    expect(group('Recent bricks').links[0]!.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('logic-brick'));

    // With only Link Bricks, the bricks' group says nothing
    localStorage.setItem(recentKey(ROOT_ORG), JSON.stringify({ dagboards: [], bricks: ['_private/ecb_rates'] }));
    await openApp('/~');
    await eventually(() => expect(group('Recent Link Bricks').names).toEqual(['ecb_rates']));
    expect(group('Recent bricks').names).toEqual([]);
    expect(group('Recent bricks').text).not.toContain('None yet.');

    // The rail has a menu of them
    await openApp('/dagboards/_new');
    await click(await find('[data-testid="sidebar-rail"] [aria-label="Recent Link Bricks"]'));
    await eventually(() => expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['ecb_rates']));
  });

  it("have no Show all or New brick in the rail's bricks menu, which says none yet with none", async () => {
    await openApp('/dagboards/_new');
    await click(await find('[data-testid="sidebar-rail"] [aria-label="Recent bricks"]'));
    const menu = await find('[role="menu"]');
    await eventually(() => expect(menu.textContent).toContain('None yet.'));
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(0);
    expect(menu.textContent).not.toContain('Show all');

    // With a brick, it lists only the brick
    await saveBrick('times21');
    recordOpened(ROOT_ORG, 'bricks', '_private/times21');
    await openApp('/dagboards/_new');
    await click(await find('[data-testid="sidebar-rail"] [aria-label="Recent bricks"]'));
    await eventually(() => expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['times21']));
  });
});

describe('the favorites, separate from the recent ones', () => {
  beforeEach(() => saveHomeSettings({ sidebarLists: 'separate' }));

  // Each test records what was opened with no page open, whose list, read before the saves, would
  // drop it from the record

  /** The favorites the workspace keeps in its user settings. */
  const savedFavorites = async (app: OpenApp) => (await app.backend.settingsRepository.getUserSettings('_root', '_private'))?.favourites;
  /** The favorites' keys of the workspace's dagboards with these ids. */
  const starred = (ids: string[]) => ids.map((id) => `dashboard:_root._private.${id}`);
  /** The sidebar's groups, in their order. */
  const sections = () => [...(sidebar()?.querySelectorAll('section') ?? [])].map((section) => section.getAttribute('aria-label'));
  const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

  it('are hidden while there are none, with no line to say so', async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    closeApp();
    recordOpened(ROOT_ORG, 'dagboards', '_private/prices');
    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['prices']));
    expect(sections()).toEqual(['Recent dagboards', 'Recent bricks']);
    expect(sidebar()!.textContent).not.toContain('Favorites');
  });

  it("list the dagboards starred on the home's cards at once, by title, above Recent dagboards, which leaves them out, and survive a reload", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['zeta', 'alpha', 'mid']);
    closeApp();
    for (const id of ['zeta', 'alpha', 'mid']) {
      recordOpened(ROOT_ORG, 'dagboards', `_private/${id}`);
    }
    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['mid', 'alpha', 'zeta']));

    await click(await find('[aria-label="Add zeta to favorites"]'));
    await eventually(() => expect(group('Favorites').names).toEqual(['zeta']));
    await click(await find('[aria-label="Add alpha to favorites"]'));
    await eventually(() => expect(group('Favorites').names).toEqual(['alpha', 'zeta']));
    expect(group('Recent dagboards').names).toEqual(['mid']);
    expect(sections()).toEqual(['Favorites', 'Recent dagboards', 'Recent bricks']);
    // Each links its dagboard, with its dot
    expect(hrefOf(group('Favorites').links[0]!)).toBe('/dagboards/alpha');
    expect(group('Favorites').links[0]!.querySelector('.mantine-NavLink-section span[aria-hidden]')).not.toBeNull();

    const reloaded = await openApp('/~');
    await eventually(() => expect(group('Favorites').names).toEqual(['alpha', 'zeta']));
    expect(group('Recent dagboards').names).toEqual(['mid']);
    expect(await savedFavorites(reloaded)).toEqual(starred(['zeta', 'alpha']));
  });

  it("unstar from each row's star, beside its link, which puts the dagboard back under Recent dagboards", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices', 'rates']);
    await app.backend.settingsRepository.saveUserSettings('_root', '_private', { favourites: starred(['rates', 'prices']) });
    closeApp();
    recordOpened(ROOT_ORG, 'dagboards', '_private/prices');
    recordOpened(ROOT_ORG, 'dagboards', '_private/rates');
    const reloaded = await openApp('/~');
    await eventually(() => expect(group('Favorites').names).toEqual(['prices', 'rates']));
    // With all of them under Favorites, Recent dagboards doesn't say none yet: it doesn't show
    expect(sections()).toEqual(['Favorites', 'Recent bricks']);

    const star = sidebar()!.querySelector<HTMLButtonElement>('section[aria-label="Favorites"] [aria-label="Remove rates from favorites"]')!;
    expect(star.hasAttribute('data-favorite')).toBe(true);
    expect(star.closest('a')).toBeNull();
    await click(star);
    await eventually(() => expect(group('Favorites').names).toEqual(['prices']));
    expect(group('Recent dagboards').names).toEqual(['rates']);
    expect(await savedFavorites(reloaded)).toEqual(starred(['prices']));
  });

  it("drop the ones the workspace doesn't have, as they're read", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await app.backend.settingsRepository.saveUserSettings('_root', '_private', { favourites: starred(['gone', 'prices']) });
    const reloaded = await openApp('/~');
    await eventually(() => expect(group('Favorites').names).toEqual(['prices']));
    await eventually(async () => expect(await savedFavorites(reloaded)).toEqual(starred(['prices'])));
  });

  it("star and unstar from the dagboard's toolbar, beside its name, at once", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    // Expanded on a dagboard's page
    localStorage.setItem('drawer-left-state.dagboards', 'open');
    await openApp('/dagboards/prices');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['prices']));
    const star = () => document.querySelector<HTMLButtonElement>('[data-tour="dagboard-toolbar"] [data-tour="dagboard-toolbar-star"]')!;
    await eventually(() => expect(star().getAttribute('aria-label')).toBe('Add to favorites'));
    expect(star().hasAttribute('data-favorite')).toBe(false);

    await click(star());
    await eventually(() => expect(group('Favorites').names).toEqual(['prices']));
    expect(sections()).toEqual(['Favorites', 'Recent bricks']);
    expect(star().getAttribute('aria-label')).toBe('Remove from favorites');
    expect(star().hasAttribute('data-favorite')).toBe(true);

    await click(star());
    await eventually(() => expect(sections()).toEqual(['Recent dagboards', 'Recent bricks']));
    expect(star().getAttribute('aria-label')).toBe('Add to favorites');
  });

  it("have the rail's star, whose menu lists them by title, and no star while there are none", async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['zeta', 'alpha', 'mid']);
    const empty = await openApp('/dagboards/_new');
    await find('[data-testid="sidebar-rail"] [aria-label="Recent dagboards"]');
    expect(rail()!.querySelector('[aria-label="Favorites"]')).toBeNull();

    // The new dagboard's page saves its tutorial as seen, reading the settings first: starring
    // while that save is on its way would lose the stars once it lands
    const seenTips = async () =>
      ((await empty.backend.settingsRepository.getUserSettings('_root', '_private'))?.siteAppearance?.styles as { seenTips?: string[] } | undefined)
        ?.seenTips;
    await eventually(async () => expect(await seenTips()).toEqual(['first-app']));
    await empty.backend.settingsRepository.saveUserSettings('_root', '_private', { favourites: starred(['zeta', 'alpha']) });
    await openApp('/dagboards/_new');
    await click(await find('[data-testid="sidebar-rail"] [aria-label="Favorites"]'));
    await eventually(() => expect(menuItems()).toEqual(['alpha', 'zeta']));
    expect([...document.querySelectorAll('[role="menuitem"]')].map(hrefOf)).toEqual(['/dagboards/alpha', '/dagboards/zeta']);
    // Before the recent ones, and with none opened but the favorites, no Recent dagboards
    const labels = [...rail()!.querySelectorAll('button[aria-label]')].map((button) => button.getAttribute('aria-label'));
    expect(labels).toContain('Favorites');
    expect(labels).not.toContain('Recent dagboards');
    expect(labels.indexOf('Favorites')).toBeLessThan(labels.indexOf('Recent bricks'));
  });
});

describe('the favorites and the recent ones, by kind', () => {
  // As above, each test records what was opened with no page open

  /** The sidebar's groups, in their order. */
  const sections = () => [...(sidebar()?.querySelectorAll('section') ?? [])].map((section) => section.getAttribute('aria-label'));
  /** The rail's menus of favorites and recent ones, in their order. */
  const railMenus = () =>
    [...rail()!.querySelectorAll('button[aria-label]')]
      .map((button) => button.getAttribute('aria-label'))
      .filter((label) => !['Expand the sidebar', 'Make', 'Search', 'Learn more', 'Set up AI', 'Visit website', 'Settings'].includes(label!));
  /** The open menu's rows, each with ★ where it has a favorite's mark. */
  const menuRows = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map((item) => `${item.textContent}${item.querySelector('[aria-label="Favorite"]') ? ' ★' : ''}`);
  /** The stars of a group's rows, by whether each is a favorite's, in their order. */
  const stars = (title: string) =>
    [...(sidebar()?.querySelectorAll<HTMLElement>(`section[aria-label="${title}"] [data-star]`) ?? [])].map((star) => star.hasAttribute('data-favorite'));
  const savedSettings = async (app: OpenApp) => app.backend.settingsRepository.getUserSettings('_root', '_private');
  const savedBricks = async (app: OpenApp) => ((await savedSettings(app))?.siteAppearance?.styles as { favoriteBricks?: string[] } | undefined)?.favoriteBricks;

  /**
   * A workspace with dagboards alpha and zeta starred, and mid, beta and zeta opened last, newest
   * last; Logic Bricks times21 and plus21, plus21 starred, and Link Bricks ecb_rates, starred, and
   * fx_rates, all four opened.
   */
  async function workspace() {
    const app = await openApp('/~');
    await saveDagboards(app, ['alpha', 'zeta', 'mid', 'beta']);
    await saveBrick('times21');
    await saveBrick('plus21');
    await saveBrick('ecb_rates', 'link');
    await saveBrick('fx_rates', 'link');
    await app.backend.settingsRepository.saveUserSettings('_root', '_private', {
      favourites: ['dashboard:_root._private.zeta', 'dashboard:_root._private.alpha'],
      siteAppearance: { styles: { favoriteBricks: ['_private/plus21', '_private/ecb_rates'] } },
    });
    closeApp();
    for (const id of ['mid', 'beta', 'zeta']) {
      recordOpened(ROOT_ORG, 'dagboards', `_private/${id}`);
    }
    for (const id of ['fx_rates', 'times21', 'ecb_rates', 'plus21']) {
      recordOpened(ROOT_ORG, 'bricks', `_private/${id}`);
    }
  }

  it('each have Show all, which opens Search at their kind, but Favorites, which mixes them', async () => {
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await saveBrick('ecb_rates', 'link');
    recordOpened(ROOT_ORG, 'dagboards', '_private/prices');
    recordOpened(ROOT_ORG, 'bricks', '_private/ecb_rates');
    await openApp('/~');
    await eventually(() => expect(sections()).toEqual(['Dagboards', 'Link Bricks']));
    for (const [title, label, category] of [
      ['Dagboards', 'Show all dagboards', 'dashboards'],
      ['Link Bricks', 'Show all Link Bricks', 'links'],
    ] as const) {
      act(() => useLayoutStore.getState().setSpotlightSearchType(null));
      await click(sidebar()!.querySelector<HTMLElement>(`section[aria-label="${title}"] [aria-label="${label}"]`)!);
      await find('input[placeholder="Search..."]');
      expect(useLayoutStore.getState().spotlightSearchType).toBe(category);
      act(() => spotlight.close());
    }

    saveHomeSettings({ sidebarLists: 'separate' });
    await click(await find('section[aria-label="Recent dagboards"] [aria-label="Add prices to favorites"]'));
    await eventually(() => expect(sections()).toContain('Favorites'));
    expect(sidebar()!.querySelector('section[aria-label="Favorites"]')!.textContent).not.toContain('Show all');
  });

  it('are mixed on a fresh browser: each kind its favorites first, by title and starred, then the ones opened last that are not', async () => {
    await workspace();
    await openApp('/~');
    await eventually(() => expect(group('Dagboards').names).toEqual(['alpha', 'zeta', 'beta', 'mid']));
    await eventually(() => expect(sections()).toEqual(['Dagboards', 'Bricks', 'Link Bricks']));
    expect(group('Bricks').names).toEqual(['plus21', 'times21']);
    expect(group('Link Bricks').names).toEqual(['ecb_rates', 'fx_rates']);
    // Each favorite's star is pressed, and shows all the time, as the group lists other ones too
    expect(stars('Dagboards')).toEqual([true, true, false, false]);
    expect(stars('Bricks')).toEqual([true, false]);
    expect(stars('Link Bricks')).toEqual([true, false]);
    const rows = [...sidebar()!.querySelectorAll('section[aria-label="Dagboards"] [data-marked]')];
    expect(rows).toHaveLength(4);
    expect(sidebar()!.querySelector('[aria-label="Remove alpha from favorites"]')).not.toBeNull();
    expect(sidebar()!.querySelector('[aria-label="Add beta to favorites"]')).not.toBeNull();
    // Each with its kind's mark, and its page
    expect(group('Link Bricks').links[0]!.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('link-brick'));
    expect(group('Bricks').links[0]!.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('logic-brick'));
    expect(hrefOf(group('Bricks').links[0]!)).toBe('/bricks/plus21');
  });

  it('fill the recent ones up to the count Settings → Home sets, past the favorites, and none adds none', async () => {
    await saveDagboards(await openApp('/~'), ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']);
    await workspace();
    setRecentShown(5);
    for (const id of ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']) {
      recordOpened(ROOT_ORG, 'dagboards', `_private/${id}`);
    }
    await openApp('/~');
    await eventually(() => expect(group('Dagboards').names).toEqual(['alpha', 'zeta', 'd6', 'd5', 'd4', 'd3', 'd2']));

    act(() => saveHomeSettings({ recentShown: 0 }));
    await eventually(() => expect(group('Dagboards').names).toEqual(['alpha', 'zeta']));
    await eventually(() => expect(group('Bricks').names).toEqual(['plus21']));
    expect(group('Link Bricks').names).toEqual(['ecb_rates']);
  });

  it('hide a group with nothing to list, but for Dagboards, which says none yet while the workspace has none', async () => {
    await openApp('/~');
    await eventually(() => expect(sections()).toEqual(['Dagboards']));
    expect(group('Dagboards').text).toContain('None yet.');
    expect(sidebar()!.textContent).not.toContain('Bricks');

    // With dagboards, none of them starred or opened, it's hidden too
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await openApp('/~');
    await eventually(() => expect(sections()).toEqual([]));
  });

  it("star and unstar from a row's star, at once, which a reload keeps", async () => {
    await workspace();
    const app = await openApp('/~');
    await eventually(() => expect(group('Bricks').names).toEqual(['plus21', 'times21']));

    await click(sidebar()!.querySelector<HTMLElement>('[aria-label="Add times21 to favorites"]')!);
    await eventually(() => expect(stars('Bricks')).toEqual([true, true]));
    expect(group('Bricks').names).toEqual(['plus21', 'times21']);
    await eventually(async () => expect(await savedBricks(app)).toEqual(['_private/plus21', '_private/ecb_rates', '_private/times21']));
    await click(sidebar()!.querySelector<HTMLElement>('[aria-label="Remove plus21 from favorites"]')!);
    await eventually(() => expect(group('Bricks').names).toEqual(['times21', 'plus21']));
    expect(stars('Bricks')).toEqual([true, false]);

    await click(sidebar()!.querySelector<HTMLElement>('[aria-label="Add mid to favorites"]')!);
    await eventually(() => expect(group('Dagboards').names).toEqual(['alpha', 'mid', 'zeta', 'beta']));

    const reloaded = await openApp('/~');
    await eventually(() => expect(group('Bricks').names).toEqual(['times21', 'plus21']));
    await eventually(() => expect(group('Dagboards').names).toEqual(['alpha', 'mid', 'zeta', 'beta']));
    expect(await savedBricks(reloaded)).toEqual(['_private/ecb_rates', '_private/times21']);
  });

  it("drop the starred bricks the workspace doesn't have, as they're read", async () => {
    const app = await openApp('/~');
    await saveBrick('times21');
    await app.backend.settingsRepository.saveUserSettings('_root', '_private', {
      favourites: [],
      siteAppearance: { styles: { favoriteBricks: ['_private/gone', '_private/times21'] } },
    });
    const reloaded = await openApp('/~');
    await eventually(() => expect(group('Bricks').names).toEqual(['times21']));
    await eventually(async () => expect(await savedBricks(reloaded)).toEqual(['_private/times21']));
  });

  /** Folders in memory, by their names, which the app can't open while they're gone, as one the browser no longer lets it read. */
  class Folders implements SourceDriver {
    readonly kind = 'folder';
    readonly stores = new Map<string, ObjectStore>();
    readonly gone = new Set<string>();

    async locate(request: AddSourceRequest): Promise<LocatedSource> {
      const name = request.folder!.name;
      this.stores.set(name, new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true }));
      return { library: name.toLowerCase(), title: name, location: name, writable: true, details: { place: name } };
    }

    async open(record: SourceRecord): Promise<SourceConnection> {
      const name = String(record.details?.place);
      if (this.gone.has(name)) {
        throw new Error(`${name} is gone`);
      }
      return { store: this.stores.get(name)!, status: async () => ({ writable: true }), close: () => {} };
    }
  }

  it("keep the stars of a source's dagboards and bricks while the app can't read it, and drop them once it's removed", async () => {
    const folders = new Folders();
    giveSourceDrivers([folders]);
    const app = await openApp('/~');
    await saveDagboards(app, ['prices']);
    await saveBrick('times21');
    await app.backend.workspaceSources!.add({ kind: 'folder', folder: { kind: 'directory', name: 'Rates' } });
    await app.backend.dagboardRepository.put({ org: '_root', bucket: 'rates', id: 'FX' }, DAGBOARD, { singleValue: { description: 'FX' } });
    await folders.stores.get('Rates')!.save({
      type: 'mq.faasd.FunctionInfo',
      id: 'fx.convert',
      object: { '@type': 'mq.faasd.FunctionInfo', metadata: { doc: 'The fx brick' }, code: 'def handle(x: float = 2) -> float:\n    return x * 2\n' },
    });
    await app.backend.settingsRepository.saveUserSettings('_root', '_private', {
      favourites: ['dashboard:_root.rates.FX', 'dashboard:_root._private.prices', 'dashboard:_root._private.gone'],
      siteAppearance: { styles: { favoriteBricks: ['rates/fx.convert', '_private/times21', '_private/gone'] } },
    });

    // The folder can't be opened now: its stars stay, while the deleted ones' go
    folders.gone.add('Rates');
    const unread = await openApp('/~');
    await eventually(async () => expect((await savedSettings(unread))?.favourites).toEqual(['dashboard:_root.rates.FX', 'dashboard:_root._private.prices']));
    await eventually(async () => expect(await savedBricks(unread)).toEqual(['rates/fx.convert', '_private/times21']));
    expect(group('Dagboards').names).toEqual(['prices']);
    expect(group('Bricks').names).toEqual(['times21']);

    // Once it's back, they're listed starred again
    folders.gone.delete('Rates');
    const back = await openApp('/~');
    await eventually(() => expect(group('Dagboards').names).toEqual(['FX', 'prices']));
    await eventually(() => expect(group('Bricks').names).toEqual(['fx.convert', 'times21']));
    expect(stars('Dagboards')).toEqual([true, true]);

    // Removed, its dagboards and bricks are gone with it, and so are their stars
    await back.backend.workspaceSources!.remove('rates');
    const removed = await openApp('/~');
    await eventually(async () => expect((await savedSettings(removed))?.favourites).toEqual(['dashboard:_root._private.prices']));
    await eventually(async () => expect(await savedBricks(removed)).toEqual(['_private/times21']));
    for (const folder of folders.stores.values()) {
      folder.close();
    }
  });

  it('show only the favorites, in the same groups, with favorites only', async () => {
    await workspace();
    setLists('favorites');
    await openApp('/~');
    await eventually(() => expect(group('Favorite dagboards').names).toEqual(['alpha', 'zeta']));
    await eventually(() => expect(sections()).toEqual(['Favorite dagboards', 'Favorite bricks', 'Favorite Link Bricks']));
    expect(group('Favorite bricks').names).toEqual(['plus21']);
    expect(group('Favorite Link Bricks').names).toEqual(['ecb_rates']);
    // Every row a favorite, the stars show on hover
    expect(stars('Favorite dagboards')).toEqual([true, true]);
    expect(sidebar()!.querySelector('[data-marked]')).toBeNull();
  });

  it('show only the ones opened last, a favorite still starred, with recent only', async () => {
    await workspace();
    setLists('recent');
    await openApp('/~');
    await eventually(() => expect(group('Recent dagboards').names).toEqual(['zeta', 'beta', 'mid']));
    await eventually(() => expect(sections()).toEqual(['Recent dagboards', 'Recent bricks', 'Recent Link Bricks']));
    expect(stars('Recent dagboards')).toEqual([true, false, false]);
    expect(group('Recent bricks').names).toEqual(['plus21', 'times21']);
    expect(group('Recent Link Bricks').names).toEqual(['ecb_rates', 'fx_rates']);
    expect(sidebar()!.textContent).not.toContain('alpha');
  });

  it('show Favorites above the recent groups, with the starred bricks, each with its icon, with separate', async () => {
    await workspace();
    setLists('separate');
    await openApp('/~');
    await eventually(() => expect(group('Favorites').names).toEqual(['alpha', 'zeta', 'plus21', 'ecb_rates']));
    await eventually(() => expect(sections()).toEqual(['Favorites', 'Recent dagboards', 'Recent bricks', 'Recent Link Bricks']));
    const [dagboard, brick, link] = [0, 2, 3].map((i) => group('Favorites').links[i]!);
    expect(dagboard.querySelector('.mantine-NavLink-section span[aria-hidden]')).not.toBeNull();
    expect(brick.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('logic-brick'));
    expect(link.querySelector('.mantine-NavLink-section svg')!.innerHTML).toBe(svgBody('link-brick'));
    expect(group('Recent dagboards').names).toEqual(['beta', 'mid']);
    expect(group('Recent bricks').names).toEqual(['times21']);
    expect(group('Recent Link Bricks').names).toEqual(['fx_rates']);
  });

  it('change at once as the setting does', async () => {
    await workspace();
    await openApp('/~');
    await eventually(() => expect(sections()).toEqual(['Dagboards', 'Bricks', 'Link Bricks']));
    act(() => saveHomeSettings({ sidebarLists: 'separate' }));
    await eventually(() => expect(sections()).toEqual(['Favorites', 'Recent dagboards', 'Recent bricks', 'Recent Link Bricks']));
    act(() => saveHomeSettings({ sidebarLists: 'favorites' }));
    await eventually(() => expect(sections()).toEqual(['Favorite dagboards', 'Favorite bricks', 'Favorite Link Bricks']));
  });

  it.each([
    ['mixed', ['Dagboards', 'Bricks', 'Link Bricks'], ['alpha ★', 'zeta ★', 'beta', 'mid']],
    ['favorites', ['Favorite dagboards', 'Favorite bricks', 'Favorite Link Bricks'], ['alpha', 'zeta']],
    ['recent', ['Recent dagboards', 'Recent bricks', 'Recent Link Bricks'], ['zeta ★', 'beta', 'mid']],
    ['separate', ['Favorites', 'Recent dagboards', 'Recent bricks', 'Recent Link Bricks'], ['alpha', 'zeta', 'plus21', 'ecb_rates']],
  ] as const)("are the rail's menus in %s", async (lists, menus, first) => {
    await workspace();
    setLists(lists);
    await openApp('/dagboards/_new');
    await eventually(() => expect(railMenus()).toEqual(menus));
    await click(rail()!.querySelector<HTMLElement>(`[aria-label="${menus[0]}"]`)!);
    await eventually(() => expect(menuRows()).toEqual(first));
  });

  it("draw the rail's group icons in the sidebar's icon colour, the bricks' the plain brick, and keep each row's kind's icon", async () => {
    await workspace();
    await openApp('/dagboards/_new');
    await eventually(() => expect(railMenus()).toEqual(['Dagboards', 'Bricks', 'Link Bricks']));
    const groupIcon = (label: string) => rail()!.querySelector<HTMLElement>(`[aria-label="${label}"] svg`)!;
    expect(groupIcon('Bricks').innerHTML).toBe(svgBody('brick'));
    expect(groupIcon('Link Bricks').innerHTML).toBe(svgBody('link-brick'));
    // Each in the same wrapper, which sets Link's colour back to the button's, as the others draw in it
    const wrapper = groupIcon('Link Bricks').parentElement!;
    expect(groupIcon('Dagboards').parentElement!.className).toBe(wrapper.className);
    expect(groupIcon('Bricks').parentElement!.className).toBe(wrapper.className);
    expect(getComputedStyle(wrapper).getPropertyValue('--mq-link-brick-color').trim()).toBe('currentColor');
    // A row still shows its kind's icon
    await click(rail()!.querySelector<HTMLElement>('[aria-label="Bricks"]')!);
    await eventually(() => expect(menuRows()).toEqual(['plus21 ★', 'times21']));
    expect(document.querySelector('[role="menuitem"] svg')!.innerHTML).toBe(svgBody('logic-brick'));

    // And in separate, the recent bricks' group
    setLists('separate');
    await openApp('/dagboards/_new');
    await eventually(() => expect(railMenus()).toEqual(['Favorites', 'Recent dagboards', 'Recent bricks', 'Recent Link Bricks']));
    expect(groupIcon('Recent bricks').innerHTML).toBe(svgBody('brick'));
    expect(groupIcon('Favorites').parentElement!.className).toBe(wrapper.className);
  });
});

/** Sets Settings → Home's mode of the sidebar's favorites and recent ones. */
function setLists(sidebarLists: HomeSettings['sidebarLists']) {
  saveHomeSettings({ sidebarLists });
}

/** Sets how many recent ones of each kind the sidebar lists. */
function setRecentShown(recentShown: HomeSettings['recentShown']) {
  saveHomeSettings({ recentShown });
}

describe('the foot', () => {
  it('has Learn more, Set up AI with "Not set up" until an AI is set up, which opens Settings → AI on its recommended way, and Settings', async () => {
    await openApp('/~');
    const setUp = await row('Set up AI');
    expect(setUp.textContent).toContain('Not set up');
    await click(setUp);
    await find('[data-testid="settings-section"] h4', 'AI');
    // on the way it opens on by itself, the recommended one while none is in use
    await find('#settings-part-ai-web-to-dagboard [data-testid="remote-ai"]');
    await click(await find('.mantine-Modal-close'));

    await click(await row('Settings'));
    await find('[data-testid="settings-section"]');

    await click(await row('Learn more'));
    const items = await eventually(() => {
      const found = [...document.querySelectorAll('[role="menuitem"]')].map((item) => [
        item.querySelector('.mantine-Menu-itemLabel')?.textContent,
        item.querySelector('.mantine-Menu-itemSection[data-position="right"]')?.textContent,
      ]);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    expect(items).toEqual([
      ['About dagboard.ai', undefined], ['Docs', undefined], ['Keyboard shortcuts', undefined],
      ['Hide tipsShort tips on the dagboard, edit mode and the brick editors', undefined], ['Tutorial: build your first app', undefined], ['Discord', undefined], ['GitHub', undefined], ['Terms of Service', undefined],
      ['Privacy Policy', undefined], ['Licences', undefined],
    ]);
    // The community's server, in a new tab
    const discord = [...document.querySelectorAll('a[role="menuitem"]')].find((item) => item.textContent === 'Discord')!;
    expect([discord.getAttribute('href'), discord.getAttribute('target'), discord.getAttribute('rel')]).toEqual([
      'https://discord.gg/JAra84ZFuR', '_blank', 'noopener noreferrer',
    ]);
    // and the public repo
    const github = [...document.querySelectorAll('a[role="menuitem"]')].find((item) => item.textContent === 'GitHub')!;
    expect([github.getAttribute('href'), github.getAttribute('target')]).toEqual(['https://github.com/micro-quant/dagboard', '_blank']);
  });

  it('has no Set up AI once an AI is set up', async () => {
    sessionStorage.setItem(STORED, KEY);
    await openApp('/~');
    await row('Settings');
    // Once the key's status is read
    await eventually(() => expect(queryClient.getQueryData(['assistant-key'])).toMatchObject({ set: true }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(sidebar()!.textContent).not.toContain('Set up AI');
  });

  it("links the app's own pages, and Discord and GitHub only once their URLs are set", () => {
    const hrefs = (config: Parameters<typeof appLearnMore>[0], shell: Parameters<typeof learnMoreItems>[2] = { docs: true, licenses: '/licenses.txt' }) =>
      Object.fromEntries(
        learnMoreItems('dagboard.ai', appLearnMore(config), shell).map((item) => [item.title, 'href' in item ? item.href : 'to' in item ? item.to : null]),
      );

    expect(hrefs({})).toEqual({
      'About dagboard.ai': '/about',
      Docs: '/docs',
      'Keyboard shortcuts': '/shortcuts',
      'Terms of Service': '/legal/terms',
      'Privacy Policy': '/legal/privacy',
      Licences: '/licences',
    });
    // A build with no licences has no page of them, and an edition with no docs no Docs
    expect(hrefs({}, { docs: true })).not.toHaveProperty('Licences');
    expect(hrefs({}, { licenses: '/licenses.txt' })).not.toHaveProperty('Docs');
    expect(Object.keys(hrefs({ discordUrl: 'https://discord.gg/x', githubUrl: 'https://github.com/x/y' }))).toEqual([
      'About dagboard.ai', 'Docs', 'Keyboard shortcuts', 'Discord', 'GitHub', 'Terms of Service', 'Privacy Policy', 'Licences',
    ]);
  });
});

describe('the rail', () => {
  it('is a column of icons with tooltips, which the browser remembers, until expanded', async () => {
    await openApp('/~');
    await click(await find('[data-testid="sidebar"] button[aria-label="Collapse the sidebar"]'));
    await find('[data-testid="sidebar-rail"]');
    expect(sidebar()).toBeNull();
    expect(useLeftDrawer.getState().state).toBe('rail');
    expect(navbarWidth()).toBe(RAIL_WIDTH);
    expect(localStorage.getItem('drawer-left-state')).toBe('rail');
    await eventually(() =>
      expect([...rail()!.querySelectorAll('[aria-label]')].map((icon) => icon.getAttribute('aria-label'))).toEqual([
        'Home', 'Expand the sidebar', 'Make', 'Search', 'Samples', 'Dagboards', 'Learn more', 'Set up AI', 'Visit website', 'Settings',
      ]),
    );

    // Its groups open as menus
    await click(rail()!.querySelector('[aria-label="Dagboards"]')!);
    await eventually(() => expect(document.body.textContent).toContain('None yet.'));

    // A new tab keeps it
    await openApp('/dagboards');
    await find('[data-testid="sidebar-rail"]');
    await click(rail()!.querySelector('[aria-label="Expand the sidebar"]')!);
    await find('[data-testid="sidebar"]');
    expect(navbarWidth()).toBe(SIDEBAR_WIDTH);
    expect(localStorage.getItem('drawer-left-state')).toBe('open');
  });

  it("starts with the app's symbol, in the wordmark's ink and teal, which goes home, as the sidebar's logo does", async () => {
    await openApp('/dagboards');
    await click(await find('[data-testid="sidebar"] button[aria-label="Collapse the sidebar"]'));
    const home = await find('[data-testid="sidebar-rail"] a[aria-label="Home"]');
    expect(rail()!.querySelector('[aria-label]')).toBe(home);
    expect(hrefOf(home)).toBe('/~');
    const svg = home.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${APP_SYMBOL.width} ${APP_SYMBOL.height}`);
    expect(svg.getAttribute('stroke-width')).toBe(String(APP_MARK.strokeWidth));
    expect([...svg.querySelectorAll('path')].map((path) => ({ d: path.getAttribute('d'), stroke: path.getAttribute('stroke') }))).toEqual(
      APP_SYMBOL.paths.map(({ d, accent }) => ({ d, stroke: accent ? 'var(--brand-accent)' : 'var(--brand-ink)' })),
    );
    await click(home);
    await eventually(() => expect(window.location.pathname).toBe('/'));
  });

  it("is remembered for a dagboard's and a brick's pages apart from the others", async () => {
    await openApp('/dagboards/_new');
    await click(await find('[data-testid="sidebar-rail"] [aria-label="Expand the sidebar"]'));
    await find('[data-testid="sidebar"]');
    expect(localStorage.getItem('drawer-left-state.dagboards')).toBe('open');

    // The home keeps its own
    await openApp('/~');
    await click(await find('[data-testid="sidebar"] button[aria-label="Collapse the sidebar"]'));
    await find('[data-testid="sidebar-rail"]');
    expect(localStorage.getItem('drawer-left-state')).toBe('rail');
    expect(localStorage.getItem('drawer-left-state.dagboards')).toBe('open');
    // And a brick's page the dagboards'
    await openApp('/bricks/_new');
    await find('[data-testid="sidebar"]');
    expect(rail()).toBeNull();
  });

  it('takes the place of closed on a wide screen, as the sidebar has no close button, so the header stays away', async () => {
    // Kept as closed from before
    localStorage.setItem('drawer-left-state', 'closed');
    await openApp('/~');
    await find('[data-testid="sidebar-rail"]');
    expect(header()).toBeNull();
    expect(document.querySelector('[data-drawer="left"] .mantine-CloseButton-root')).toBeNull();

    await click(rail()!.querySelector('[aria-label="Expand the sidebar"]')!);
    await find('[data-testid="sidebar"]');
    expect(document.querySelector('[data-drawer="left"] .mantine-CloseButton-root')).toBeNull();
    expect(document.querySelector('[aria-label="Close the menu"]')).toBeNull();
    expect(localStorage.getItem('drawer-left-state')).toBe('open');
  });
});

describe('on a phone', () => {
  it("has a header with the menu button and the whole logo, whose menu button opens the sidebar as a sheet, never a rail, which its collapse button and a link close", async () => {
    localStorage.setItem('drawer-left-state', 'rail');
    // A phone's screen
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    // A page other than the home, which the sheet's Home link leaves
    await openApp('/about');
    const button = await find('[aria-label="Open the menu"]');
    // No robot on a page that doesn't offer the assistant, as a dagboard's does
    expect([...header()!.querySelectorAll('[aria-label]')].map((it) => it.getAttribute('aria-label'))).toEqual([
      'Open the menu', 'Go Home',
    ]);
    // Search is the sidebar's
    expect(header()!.querySelector('input')).toBeNull();
    // Collapsed, the drawer is the sidebar, with its collapse button in place of a close button
    expect(sidebar()).not.toBeNull();
    expect(rail()).toBeNull();
    expect(sidebar()!.querySelector('[aria-label="Collapse the sidebar"]')).not.toBeNull();
    expect(document.querySelector('[data-drawer="left"] .mantine-CloseButton-root')).toBeNull();

    await click(button);
    expect(useLeftDrawer.getState().sheet).toBe(true);
    await find('[data-tour="menu-toggle"][aria-expanded="true"]');
    // Which puts the sheet away, and leaves the rail a wide screen has
    await click(sidebar()!.querySelector<HTMLElement>('[aria-label="Collapse the sidebar"]')!);
    expect(useLeftDrawer.getState()).toMatchObject({ sheet: false, state: 'rail' });

    await click(button);
    expect(useLeftDrawer.getState().sheet).toBe(true);
    await click(await row('Home'));
    await eventually(() => expect(useLeftDrawer.getState().sheet).toBe(false));
    await openApp('/dagboards/_new');
    // A dagboard's page too has the sidebar as its sheet
    await find('[aria-label="Open the menu"]');
    expect(sidebar()).not.toBeNull();
    expect(rail()).toBeNull();
  });

  it('gives the focus to the menu button once Settings, opened from the sheet that it put away, closes', async () => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    await openApp('/about');
    // The spotlight's store outlives an app, and an earlier test leaves it open
    act(() => spotlight.close());
    const button = await find('[aria-label="Open the menu"]');
    await click(button);
    expect(useLeftDrawer.getState().sheet).toBe(true);
    const settings = await row('Settings');
    settings.focus();
    await click(settings);
    // Settings puts the sheet away, so its row is out of reach as Settings closes
    const close = await find('[role="dialog"] [aria-label="Close"]');
    expect(useLeftDrawer.getState().sheet).toBe(false);
    await click(close);
    await eventually(() => expect(close.isConnected).toBe(false));
    await eventually(() => expect(document.activeElement).toBe(document.querySelector('[aria-label="Open the menu"]')));
  });
});
