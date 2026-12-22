// @vitest-environment jsdom
// The home's two states, with a fixture index of two samples: the first visit, with
// Open a sample and its chips, what to expect, its row of samples, "New here?", whose × turns it
// off, and the community's links; once there's a dagboard,
// its title, Home, as the tab's, the samples' row, whose × turns it off and says where to bring it back, and All dagboards, with
// their count, sort and view, or Recent dagboards, each card with its picture or its icon, and its
// line; each start page; and Settings → Home, which this browser keeps, and the sidebar's
// recent count that it sets. Once it shows what it loaded, it takes over from index.html's copy of
// the first visit's home, with what was typed into the copy's prompt.
import { act } from 'react';
import { bricksIn, dagboardLine, updatedWhen } from '@microquant/app-shell/home/Dagboards.tsx';
import { HOME_KEY, readHomeSettings } from '@microquant/app-shell/home/settings.ts';
import { RECENT_KEY } from '@microquant/app-shell/sidebar/recent.ts';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRERENDERED_HOME_ID, PRERENDERED_HOME_KEY } from '../src/prerendered-home.ts';
import type { Sample } from '../src/samples.ts';
import { HOME_CHIPS, SAMPLES as BUILT_SAMPLES } from '@microquant/samples';
import { click, closeApp, connect, eventually, find, newWorkspace, openApp, openSettingsFromSidebar, typeInto, type OpenApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const HEADLINE = 'Build intelligible apps by assembling code bricks.';

const SAMPLES: Pick<Sample, 'id' | 'file' | 'line' | 'category'>[] = [
  { id: 'Prices', file: 'prices', line: 'Made-up prices, with indicators.', category: 'Finance' },
  { id: 'Euro rates', file: 'euro-rates', line: 'Ten currencies per euro.', category: 'Science and weather' },
];

beforeEach(() => {
  // The app's own samples/index.json, and nothing else
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      return url.pathname === '/samples/index.json'
        ? new Response(JSON.stringify({ samples: SAMPLES }))
        : new Response('Not found', { status: 404, statusText: 'Not Found' });
    }),
  );
});

const hrefOf = (element: Element | null | undefined) => element?.getAttribute('href')?.split('?')[0];
/**
 * Whether a grid narrower than the welcome's wide row hides `element`, by its class's container
 * query, which jsdom doesn't apply: the browser tests check the widths themselves.
 */
const hiddenWhenNarrow = (element: Element) => {
  const css = [...document.querySelectorAll('style')].map((style) => style.textContent).join('');
  return [...element.classList].some((name) => css.includes(`@container simple-grid (max-width: 559.98px){.${name}{display:none;}}`));
};
const main = () => document.querySelector('main')!;
const inMain = (selector: string, text: string) =>
  [...main().querySelectorAll<HTMLElement>(selector)].find((element) => element.textContent?.trim() === text);
/** The dagboards' cards or rows, by name, in their order. */
const dagboardNames = () => [...document.querySelectorAll('.dashboard-card')].map((card) => card.querySelector('p')?.textContent);
const dialogTitles = () => [...document.querySelectorAll('[role="dialog"] .mantine-Modal-title')].map((title) => title.textContent);

// The store's clock, which stamps each save
let now: Date;

const HOUR = 60 * 60 * 1000;

/**
 * A workspace with three dagboards, saved an hour apart: b-old first, then c-mid, then a-new.
 */
async function threeDagboards(): Promise<OpenApp> {
  const start = Date.now();
  now = new Date(start - 4 * HOUR);
  newWorkspace(() => now);
  const app = await openApp('/~');
  for (const [id, hoursAgo] of [['b-old', 3], ['c-mid', 2], ['a-new', 1]] as const) {
    now = new Date(start - hoursAgo * HOUR);
    await app.backend.dagboardRepository.put({ org: '_root', bucket: '_private', id }, DAGBOARD, { singleValue: { description: id } });
  }
  closeApp();
  return app;
}

const setHome = (settings: object) => localStorage.setItem(HOME_KEY, JSON.stringify(settings));
const setRecent = (dagboards: string[]) => localStorage.setItem(RECENT_KEY, JSON.stringify({ dagboards, bricks: [] }));

/** Picks `value` in a native select, as a user does. */
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** The Settings dialog's Home section, from the sidebar's gear. */
async function openHomeSettings(): Promise<HTMLElement> {
  await openSettingsFromSidebar('home');
  await find('[data-testid="settings-section"] h4', 'Home');
  return document.querySelector<HTMLElement>('[data-testid="settings-section"]')!;
}

/** The input of the section's radio or checkbox with this label. */
function control(section: HTMLElement, label: string): HTMLInputElement {
  const found = [...section.querySelectorAll('label')].find((it) => it.textContent === label);
  expect(found, label).toBeDefined();
  return section.querySelector<HTMLInputElement>(`#${found!.htmlFor}`)!;
}

describe('the first visit', () => {
  it('leads with the headline and the large prompt, then the chips, the samples and "New here?"', async () => {
    const { text } = await openApp('/~');
    await find('h1', HEADLINE);
    // The welcome's headline is its own, so the tab says the app's name alone
    expect(document.title).toBe('dagboard.ai');
    expect(text()).toContain('Turn a notebook, script or spreadsheet into a data app that runs in your browser.');
    // Its key word in the logo's teal, and only that word
    expect([...main().querySelectorAll<HTMLElement>('.app-key')].map((key) => [key.textContent, key.style.color, key.style.fontWeight])).toEqual([
      ['intelligible', 'var(--app-key)', '600'],
    ]);
    await find('[data-prompt="large"]');
    const chips = [...main().querySelectorAll('[data-prompt="large"] + div button, [data-prompt="large"] + div a')].map((it) => it.textContent);
    expect(chips).toEqual(['Open a sample', 'Upgrade a notebook', 'Port a Python app', 'Upgrade a spreadsheet', 'DIY from scratch']);
    // Open a sample opens the featured sample of the index the app was built with, the gallery's
    // first, which See all's gallery has with the others
    const featured = [...BUILT_SAMPLES].sort((a, b) => (a.featured ?? Infinity) - (b.featured ?? Infinity))[0]!;
    expect(hrefOf(inMain('a', 'Open a sample'))).toBe(`/samples/${featured.file}`);
    // Then what to expect, with Open source, which links the public repo
    expect([...main().querySelectorAll('ul[aria-label="What to expect"] > li')].map((item) => item.textContent?.replace(/^·/, ''))).toEqual([
      'Runs in your browser',
      'No sign-up needed',
      'Your own AI key',
      'Open source',
    ]);
    expect(hrefOf(inMain('a', 'Open source'))).toBe('https://github.com/micro-quant/dagboard');

    await find('h2', 'Or open a sample');
    await eventually(() => expect(main().querySelectorAll('[data-testid="sample-tile"]')).toHaveLength(2));
    expect(hrefOf(inMain('a', 'See all 2 samples'))).toBe('/samples/');
    const newHere = await find('section[aria-labelledby="new-here"]');
    expect(newHere.textContent).toContain('A dagboard is a data app built by assembling bricks with Python inside.');
    expect([...newHere.querySelectorAll('li')].map((step) => step.querySelector('p')?.textContent)).toEqual([
      'Describe it',
      'Make the bricks',
      'Assemble the app',
      'Play with it',
    ]);
    // Last, the community's links, in a new tab
    const community = await find('section[aria-labelledby="welcome-community"]');
    expect([...community.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('target')])).toEqual([
      ['GitHub', 'https://github.com/micro-quant/dagboard', '_blank'],
      ['Discord', 'https://discord.gg/JAra84ZFuR', '_blank'],
    ]);
  });

  it('shows one row of samples, the featured first: four tiles, two of which a narrow grid hides, and as many places while they load', async () => {
    const many: Pick<Sample, 'id' | 'file' | 'line' | 'featured'>[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ({ id, file: id.toLowerCase(), line: `Sample ${id}.` }));
    many[4]!.featured = 1;
    many[2]!.featured = 2;
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await answered;
        return new Response(JSON.stringify({ samples: many }));
      }),
    );
    await openApp('/~');
    await find('h2', 'Or open a sample');
    const inRow = (testId: string) => [...main().querySelectorAll(`[data-testid="${testId}"]`)];

    // While the index loads, a place for each of the row's tiles, and the label has the build's count
    expect(inRow('sample-tile-place').map(hiddenWhenNarrow)).toEqual([false, false, true, true]);
    expect(inMain('a', `See all ${BUILT_SAMPLES.length} samples`)).toBeDefined();

    answer();
    await eventually(() => expect(inRow('sample-tile')).toHaveLength(4));
    expect(inRow('sample-tile').map((tile) => tile.textContent)).toEqual(['E', 'C', 'A', 'B']);
    expect(inRow('sample-tile').map(hiddenWhenNarrow)).toEqual([false, false, true, true]);
    expect(inRow('sample-tile-place')).toEqual([]);
    expect(hrefOf(inMain('a', 'See all 6 samples'))).toBe('/samples/');
  });

  it('opens the conversion from Upgrade a notebook, Port a Python app and Upgrade a spreadsheet, and a new dagboard from DIY from scratch', async () => {
    // An AI is linked, so the conversion opens at once
    sessionStorage.setItem('microquant.assistant.key', 'sk-ant-api03-home-test-key-0123456789');
    await openApp('/~');
    for (const chip of ['Upgrade a notebook', 'Port a Python app', 'Upgrade a spreadsheet']) {
      await click(await find('main button', chip));
      await eventually(() => expect(dialogTitles()).toContain('Convert a notebook or code'));
      await click(await find('[role="dialog"] .mantine-Modal-close'));
      await eventually(() => expect(dialogTitles()).not.toContain('Convert a notebook or code'));
    }
    // Empty, in edit mode, and stored only on Save
    expect(hrefOf(await find('main a', 'DIY from scratch'))).toBe('/dagboards/_new');
  });

  it('always shows "New here?" on the welcome, with no × to close it', async () => {
    await openApp('/~');
    await find('section[aria-labelledby="new-here"]');
    expect(document.querySelector('[aria-label=\'Hide "New here?"\']')).toBeNull();
  });
});

describe('once there is a dagboard', () => {
  it('shows the one-line prompt, the samples in a row, mixed across the categories, and All dagboards, latest first, as cards', async () => {
    await threeDagboards();
    const { text } = await openApp('/~');
    await find('[data-prompt="line"]');

    const row = await find('section[aria-labelledby="home-samples"]');
    await eventually(() =>
      expect([...row.querySelectorAll('a')].map((link) => [link.textContent, hrefOf(link)])).toEqual([
        ['Euro rates', '/samples/euro-rates'],
        ['Prices', '/samples/prices'],
        ['All samples', '/samples/'],
      ]),
    );

    await find('h2', 'All dagboards');
    expect((await find('[data-testid="dagboards-count"]')).textContent).toBe('3');
    await eventually(() => expect(dagboardNames()).toEqual(['a-new', 'c-mid', 'b-old']));
    expect(hrefOf(document.querySelector('.dashboard-card'))).toBe('/dagboards/a-new');
    expect(document.querySelector('[data-view="cards"]')).not.toBeNull();
    // Each with when it was updated and how many bricks it has
    await eventually(() =>
      expect([...document.querySelectorAll('.dashboard-card')].map((card) => card.textContent)).toEqual([
        'a-new1 hour ago · 1 brick',
        'c-mid2 hours ago · 1 brick',
        'b-old3 hours ago · 1 brick',
      ]),
    );
    expect(text()).not.toContain('Updated');
    // One bucket, so no groups, and backup and restore are in Settings' Storage
    expect(document.querySelector('.mantine-Accordion-control')).toBeNull();
    expect(text()).not.toContain('Export workspace');
  });

  it('is titled Home, as the tab is, and the sidebar says it is the page open, until another page opens', async () => {
    await threeDagboards();
    const { router } = await openApp('/~');
    const title = await find('h1', 'Home');
    expect(title.closest('section')?.getAttribute('aria-labelledby')).toBe(title.id);
    // Above the prompt
    expect(title.compareDocumentPosition(await find('[data-prompt="line"]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await eventually(() => expect(document.title).toBe('Home · dagboard.ai'));
    expect(document.querySelector('[data-testid="sidebar"] a[aria-label="Home"]')?.getAttribute('aria-current')).toBe('page');

    await navigated(router, () => router.navigate({ to: '/dagboards/$dashboardId', params: { dashboardId: 'a-new' } }));
    // Which the dagboard's own name takes over
    await eventually(() => expect(document.title).toBe('a-new · dagboard.ai'));
    // A dagboard's page has the rail, whose home isn't selected there
    expect((await find('[data-testid="sidebar-rail"] a[aria-label="Home"]')).hasAttribute('aria-current')).toBe(false);
  });

  it('shows only the first few of a long index in the row, mixed across the categories, and as many places while it loads', async () => {
    const many = Array.from({ length: 8 }, (_, at) => ({
      id: `Sample ${at}`,
      file: `sample-${at}`,
      line: '',
      category: at % 2 === 0 ? 'Science and weather' : 'Finance',
    }));
    let index!: () => void;
    const loaded = new Promise<void>((resolve) => (index = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (new URL(input instanceof Request ? input.url : String(input), location.href).pathname !== '/samples/index.json') {
          return new Response('Not found', { status: 404, statusText: 'Not Found' });
        }
        await loaded;
        return new Response(JSON.stringify({ samples: many }));
      }),
    );
    await threeDagboards();
    await openApp('/~');
    const row = await find('section[aria-labelledby="home-samples"]');
    await eventually(() => expect(row.querySelectorAll('.mantine-Skeleton-root')).toHaveLength(HOME_CHIPS));

    index();
    await eventually(() =>
      expect([...row.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
        'Sample 0',
        'Sample 1',
        'Sample 2',
        'Sample 3',
        'Sample 4',
        'All samples',
      ]),
    );
    expect(row.querySelectorAll('.mantine-Skeleton-root')).toHaveLength(0);
  });

  it('shows the picture a dagboard has, and the icon of one without, on a tinted tile', async () => {
    await threeDagboards();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 100" fill="none"><polyline points="8,90 232,10" stroke="#2F8F94"/></svg>';
    await connect().snapshots.keepPreview({ org: '_root', bucket: '_private', id: 'c-mid' }, svg);
    await openApp('/~');
    const pictures = () =>
      [...document.querySelectorAll('.dashboard-card')].map((card) => card.querySelector('img')?.getAttribute('src') ?? card.querySelector('[data-picture]')?.getAttribute('data-picture'));
    await eventually(() => expect(pictures()).toEqual(['icon', `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, 'icon']));
    // The picture says nothing the title doesn't
    expect(document.querySelector('.dashboard-card img')?.getAttribute('alt')).toBe('');
  });

  it('sorts by name and by favourite, shows a list, and keeps both in this browser', async () => {
    await threeDagboards();
    await openApp('/~');
    await eventually(() => expect(dagboardNames()).toEqual(['a-new', 'c-mid', 'b-old']));
    const sort = await find<HTMLSelectElement>('#home-dagboards-sort');
    expect([...sort.options].map((option) => option.textContent)).toEqual(['Last updated', 'Name', 'Favorite']);

    await choose(sort, 'name');
    await eventually(() => expect(dagboardNames()).toEqual(['a-new', 'b-old', 'c-mid']));

    // The favourites first, then by name
    await click(await find('[aria-label="Add c-mid to favorites"]'));
    await choose(sort, 'favourite');
    await eventually(() => expect(dagboardNames()).toEqual(['c-mid', 'a-new', 'b-old']));
    expect((await find('[aria-label="Remove c-mid from favorites"]')).hasAttribute('data-favorite')).toBe(true);

    await click(await find('button[aria-label="List"]'));
    await find('[data-view="list"]');
    expect(document.querySelector('[data-view="cards"]')).toBeNull();
    expect(dagboardNames()).toEqual(['c-mid', 'a-new', 'b-old']);

    await openApp('/~');
    await find('[data-view="list"]');
    expect((await find<HTMLSelectElement>('#home-dagboards-sort')).value).toBe('favourite');
    expect(readHomeSettings()).toMatchObject({ sort: 'favourite', view: 'list' });
  });

  it("deletes a dagboard from its card's menu once the user confirms, and from a row's in the List view", async () => {
    await threeDagboards();
    const app = await openApp('/~');
    await eventually(() => expect(dagboardNames()).toEqual(['a-new', 'c-mid', 'b-old']));
    const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

    // Cancel keeps it
    await click(await find('[data-view="cards"] [aria-label="Actions for c-mid"]'));
    await eventually(() => expect(menuItems()).toEqual(['Delete']));
    await click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
    await eventually(() => expect(dialogTitles()).toEqual(['Delete c-mid']));
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((button) => button.textContent === 'Cancel')!);
    await eventually(() => expect(dialogTitles()).toEqual([]));
    expect(dagboardNames()).toEqual(['a-new', 'c-mid', 'b-old']);

    // Delete, confirmed with the word, deletes it, and the list drops it
    await click(await find('[data-view="cards"] [aria-label="Actions for c-mid"]'));
    await click(await find('[role="menuitem"]', 'Delete'));
    await typeInto(await find<HTMLInputElement>('[role="dialog"] input[placeholder="Delete"]'), 'Delete');
    await click(await find('[role="dialog"] button[type="submit"]'));
    await eventually(() => expect(dagboardNames()).toEqual(['a-new', 'b-old']));
    await eventually(() => expect(dialogTitles()).toEqual([]));
    expect((await app.backend.dagboardRepository.listSummaries('_root')).map(({ name }) => name).sort()).toEqual(['a-new', 'b-old']);

    // A row of the List view has the menu too
    await click(await find('button[aria-label="List"]'));
    await find('[data-view="list"]');
    await click(await find('[data-view="list"] [aria-label="Actions for b-old"]'));
    await eventually(() => expect(menuItems()).toEqual(['Delete']));
  });

  it('shows a name in full on hover, which a long one\'s card and row cut', async () => {
    const long = 'Quarterly revenue by region and product line versus forecast';
    const app = await openApp('/~');
    await app.backend.dagboardRepository.put({ org: '_root', bucket: '_private', id: long }, DAGBOARD, { singleValue: {} });
    closeApp();
    await openApp('/~');
    const name = () => document.querySelector('.dashboard-card p');
    await eventually(() => expect(name()?.textContent).toBe(long));
    expect(name()!.getAttribute('title')).toBe(long);

    await click(await find('button[aria-label="List"]'));
    await find('[data-view="list"]');
    expect(name()!.textContent).toBe(long);
    expect(name()!.getAttribute('title')).toBe(long);
  });

  it("closes the samples' row with its ×, which turns its setting off and says where to bring it back", async () => {
    await threeDagboards();
    await openApp('/~');
    await click(await find('[aria-label="Hide samples"]'));
    await eventually(() => expect(document.querySelector('section[aria-labelledby="home-samples"]')).toBeNull());
    const line = await find('main [role="status"]');
    expect(line.textContent).toBe('Samples hidden. Bring them back in Settings → Home.');
    expect(readHomeSettings().showSamples).toBe(false);

    // Its link opens Settings at Home
    await click(await find('main [role="status"] button', 'Settings → Home'));
    await find('[data-testid="settings-section"] h4', 'Home');
    expect(control(document.querySelector('[data-testid="settings-section"]')!, 'Show samples').checked).toBe(false);

    // A later visit is quiet
    await openApp('/~');
    await find('h2', 'All dagboards');
    expect(document.querySelector('section[aria-labelledby="home-samples"]')).toBeNull();
    expect(document.querySelector('main [role="status"]')).toBeNull();
  });

  it('shows Recent dagboards in place of All dagboards when it is the start page, from the record of what was opened', async () => {
    await threeDagboards();
    setHome({ startPage: 'recent' });
    // A dagboard the workspace no longer has is left out
    setRecent(['_private/b-old', '_private/gone', '_private/a-new']);
    await openApp('/~');
    await find('#home-dagboards', 'Recent dagboards');
    await eventually(() => expect(dagboardNames()).toEqual(['b-old', 'a-new']));
    expect((await find('[data-testid="dagboards-count"]')).textContent).toBe('2');
    expect(document.querySelector('#home-dagboards-sort')).toBeNull();
  });
});

describe('the start page', () => {
  it('is All dagboards by default, which the app opened at the home shows', async () => {
    await threeDagboards();
    setRecent(['_private/c-mid']);
    const { router } = await openApp('/~');
    await find('h2', 'All dagboards');
    expect(router.state.location.pathname).toBe('/~');
  });

  it('shows the welcome whichever it is while the workspace has no dagboard', async () => {
    setHome({ startPage: 'recent' });
    await openApp('/~');
    await find('h1', HEADLINE);
    expect(document.querySelector('h2#home-dagboards')).toBeNull();
  });

  it('shows the welcome where the app opens when it is Welcome, and the home later: from Your dagboards, and Back', async () => {
    await threeDagboards();
    setHome({ startPage: 'welcome' });
    const { router } = await openApp('/~');
    await find('h1', HEADLINE);
    await find('[data-prompt="large"]');
    expect(document.querySelector('h2#home-dagboards')).toBeNull();

    await navigated(router, () => router.navigate({ to: '/dagboards/$dashboardId', params: { dashboardId: 'a-new' } }));
    await click(await find('[data-tour="dagboard-toolbar-home"]'));
    await find('h2', 'All dagboards');
    expect(router.state.location.pathname).toBe('/~');
    expect(document.querySelector('[data-prompt="large"]')).toBeNull();

    // Back to the dagboard, then to the page the app opened at, which is the home now
    await act(() => router.history.back());
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/a-new'));
    await act(() => router.history.back());
    await eventually(() => expect(router.state.location.pathname).toBe('/~'));
    await find('h2', 'All dagboards');

    // The app opened again shows the welcome
    await openApp('/~');
    await find('h1', HEADLINE);
    expect(document.querySelector('h2#home-dagboards')).toBeNull();
  });
});

describe('Settings → Home', () => {
  it('comes first, with its defaults, and changes the home at once', async () => {
    await threeDagboards();
    await openApp('/~');
    await find('h2', 'All dagboards');
    await openSettingsFromSidebar();
    // The first section, with the start page as its status
    await find('[data-testid="settings-section"] h4', 'Home');
    expect(document.querySelector('[data-section="home"]')?.textContent).toContain('Start page: All dagboards');
    const section = document.querySelector<HTMLElement>('[data-testid="settings-section"]')!;
    // Three start pages, and no other choice of what the home shows
    expect([...section.querySelectorAll('input[type="radio"]')]).toHaveLength(3);
    expect(control(section, 'All dagboards').checked).toBe(true);
    expect(control(section, 'Show samples').checked).toBe(true);
    expect(section.textContent).not.toContain('New here');
    expect(section.textContent).not.toContain('Saved in this browser');
    const [recentShown, sidebarLists] = section.querySelectorAll('select');
    expect([...recentShown!.options].map((option) => option.textContent)).toEqual(['5', '10', 'None']);
    expect(recentShown!.value).toBe('5');
    expect([...sidebarLists!.options].map((option) => option.textContent)).toEqual(['Mixed', 'Favorites only', 'Recent only', 'Both']);
    expect(sidebarLists!.value).toBe('mixed');

    await click(control(section, 'Recent dagboards'));
    await find('#home-dagboards', 'Recent dagboards');
    await click(control(section, 'Show samples'));
    await eventually(() => expect(document.querySelector('section[aria-labelledby="home-samples"]')).toBeNull());
    // Turned off in Settings, the samples leave no line
    expect(document.querySelector('main [role="status"]')).toBeNull();

    await click(control(section, 'Welcome'));
    await find('h1', HEADLINE);
    expect(document.querySelector('[data-section="home"]')?.textContent).toContain('Start page: Welcome');
    expect(JSON.parse(localStorage.getItem(HOME_KEY)!)).toMatchObject({ startPage: 'welcome', showSamples: false });
  });

  it("sets how many recent dagboards the sidebar lists: 5, 10 or none", async () => {
    await threeDagboards();
    const ids = Array.from({ length: 10 }, (_, i) => `d${i}`);
    const app = await openApp('/~');
    for (const id of ids) {
      await app.backend.dagboardRepository.put({ org: '_root', bucket: '_private', id }, DAGBOARD, { singleValue: { description: id } });
    }
    setRecent(ids.map((id) => `_private/${id}`));
    await openApp('/~');
    const recentLinks = () => document.querySelectorAll('[data-testid="sidebar"] section[aria-label="Dagboards"] a');
    await eventually(() => expect(recentLinks()).toHaveLength(5));

    const section = await openHomeSettings();
    const recentShown = section.querySelector('select')!;
    await choose(recentShown, '10');
    await eventually(() => expect(recentLinks()).toHaveLength(10));
    await choose(recentShown, '0');
    await eventually(() => expect(document.querySelector('[data-testid="sidebar"] section[aria-label="Dagboards"]')).toBeNull());
    expect(readHomeSettings().recentShown).toBe(0);
  });

  it('sets how the sidebar lists the favorites and the recent ones, which it follows at once', async () => {
    await threeDagboards();
    const app = await openApp('/~');
    await app.backend.dagboardRepository.put({ org: '_root', bucket: '_private', id: 'd0' }, DAGBOARD, { singleValue: { description: 'd0' } });
    setRecent(['_private/d0']);
    await openApp('/~');
    const sections = () => [...document.querySelectorAll('[data-testid="sidebar"] section')].map((it) => it.getAttribute('aria-label'));
    await eventually(() => expect(sections()).toEqual(['Dagboards']));

    const section = await openHomeSettings();
    const sidebarLists = section.querySelectorAll('select')[1]!;
    await choose(sidebarLists, 'recent');
    await eventually(() => expect(sections()).toEqual(['Recent dagboards']));
    await choose(sidebarLists, 'separate');
    await eventually(() => expect(sections()).toEqual(['Recent dagboards', 'Recent bricks']));
    await choose(sidebarLists, 'favorites');
    await eventually(() => expect(sections()).toEqual([]));
    expect(readHomeSettings().sidebarLists).toBe('favorites');
    expect(JSON.parse(localStorage.getItem(HOME_KEY)!)).toMatchObject({ sidebarLists: 'favorites' });
  });

  it('reads unknown or broken settings as the defaults', async () => {
    localStorage.setItem(HOME_KEY, '{"startPage":"elsewhere","recentShown":7,"showSamples":false');
    expect(readHomeSettings()).toMatchObject({ startPage: 'all', recentShown: 5, showSamples: true, sidebarLists: 'mixed' });
    setHome({ startPage: 'elsewhere', recentShown: 7, showSamples: false, sidebarLists: 'all of them' });
    expect(readHomeSettings()).toMatchObject({ startPage: 'all', recentShown: 5, showSamples: false, sidebarLists: 'mixed' });
  });

  it("reads earlier releases' settings in today's terms: Home as what Home shows said, Last dagboard as Welcome", async () => {
    setHome({ startPage: 'home', middle: 'recent' });
    expect(readHomeSettings().startPage).toBe('recent');
    setHome({ startPage: 'home', middle: 'all' });
    expect(readHomeSettings().startPage).toBe('all');
    setHome({ startPage: 'home' });
    expect(readHomeSettings().startPage).toBe('all');
    setHome({ startPage: 'last', showNewHere: false });
    expect(readHomeSettings()).toMatchObject({ startPage: 'welcome' });
    expect(readHomeSettings()).not.toHaveProperty('showNewHere');
  });
});

describe("index.html's copy of the first visit's home", () => {
  /** A copy of the home, as the build puts it before the app's root, with `typed` in its prompt. */
  function copyOfHome(typed: string): HTMLElement {
    const copy = document.createElement('div');
    copy.id = PRERENDERED_HOME_ID;
    copy.innerHTML = '<div data-prompt="large"><textarea></textarea></div>';
    copy.querySelector('textarea')!.value = typed;
    document.body.prepend(copy);
    return copy;
  }

  afterEach(() => document.getElementById(PRERENDERED_HOME_ID)?.remove());

  it('goes once the welcome shows, and its prompt\'s text moves to the welcome\'s, and the next page keeps it', async () => {
    localStorage.setItem(PRERENDERED_HOME_KEY, 'off');
    const copy = copyOfHome('Prices of my portfolio');
    await openApp('/~');
    await find('h1', HEADLINE);
    expect(copy.isConnected).toBe(false);
    expect(main().querySelector<HTMLTextAreaElement>('[data-prompt="large"] textarea')!.value).toBe('Prices of my portfolio');
    expect(localStorage.getItem(PRERENDERED_HOME_KEY)).toBeNull();
  });

  it('goes once the dagboards show, where the workspace has one', async () => {
    await threeDagboards();
    closeApp();
    const copy = copyOfHome('');
    await openApp('/~');
    await find('[data-prompt="line"]');
    await eventually(() => expect(copy.isConnected).toBe(false));
    // So the next page keeps no copy of the welcome
    expect(localStorage.getItem(PRERENDERED_HOME_KEY)).toBe('off');
  });
});

describe("a card's last update", () => {
  const at = new Date('2026-10-20T12:00:00Z');
  it('is relative for a week, and a date after that', () => {
    expect(updatedWhen('2026-10-20T11:59:50Z', at)).toBe('just now');
    expect(updatedWhen('2026-10-20T11:55:00Z', at)).toBe('5 minutes ago');
    expect(updatedWhen('2026-10-20T09:00:00Z', at)).toBe('3 hours ago');
    expect(updatedWhen('2026-10-19T12:00:00Z', at)).toBe('yesterday');
    expect(updatedWhen('2026-10-01T12:00:00Z', at)).toBe(new Date('2026-10-01T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    expect(updatedWhen('2025-10-01T12:00:00Z', at)).toContain('2025');
    expect(updatedWhen('', at)).toBeUndefined();
  });
});

describe("a card's line", () => {
  it('says when it was updated, capitalised, and how many bricks it has, leaving out what isn\'t known', () => {
    expect(dagboardLine('yesterday', 5)).toBe('Yesterday · 5 bricks');
    expect(dagboardLine('2 hours ago', 1)).toBe('2 hours ago · 1 brick');
    expect(dagboardLine('Oct 12', 0)).toBe('Oct 12 · 0 bricks');
    expect(dagboardLine('just now', undefined)).toBe('Just now');
    expect(dagboardLine(undefined, 7)).toBe('7 bricks');
  });

  it('counts the bricks of the DAG, and not its widgets', () => {
    expect(bricksIn(DAGBOARD)).toBe(1);
    expect(bricksIn({ dag: { nodes: { 1: { function: { functionId: 'a' } }, 2: { function: { functionId: 'a' } }, 3: { widget: {} } } } })).toBe(2);
    expect(bricksIn({})).toBe(0);
  });
});
