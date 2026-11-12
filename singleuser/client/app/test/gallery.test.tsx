// @vitest-environment jsdom
// The samples on the app's harness, with a fixture index of two samples and their
// bundles in the app's samples/: opening a sample at its link, which imports it with its snapshot
// and lands on its dagboard's URL; a sample opened before, which keeps the user's dagboard, and its
// ⋯'s Start over, which replaces it once confirmed, and only a sample's dagboard has; a sample
// the index lacks, a failed download, and its Try again, which keeps the focus when it fails again;
// each sample's picture, which its dagboard keeps when the import writes it; the welcome's row of
// samples, and its and the menu's links to the gallery, the site's page, which the app's router has
// no page of; and no request that the browser keep the workspace until the tab's first save, which
// reaches the window once, and changes nothing in a browser without persist().
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, store, typeInto, type OpenApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { writeBundle } from '@microquant/monoserver/bundles';
import { PYODIDE_PYTHON } from '@microquant/monoserver/runtimes';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sample } from '../src/samples.ts';

// jsdom's page has its own Uint8Array, and fflate, which zips bundles, tells a file's bytes from a
// folder by instanceof, so the page gets Node's, as in bundles.slow.test.tsx
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;

const SAMPLES: Sample[] = [
  {
    id: 'Prices',
    file: 'prices',
    line: 'Made-up prices, with indicators.',
    tags: ['sample', 'markets'],
    credit: 'The data is made up.',
    licence: 'None needed.',
    category: 'Finance',
    bundle: 'prices.zip',
    preview: 'prices.svg',
    chart: 'candles',
  },
  {
    id: 'Euro rates',
    file: 'euro-rates',
    line: 'Ten currencies per euro.',
    tags: ['sample', 'fx'],
    credit: 'From the ECB.',
    licence: 'Free to reuse.',
    category: 'Science and weather',
    bundle: 'euro-rates.zip',
  },
];
const [PRICES, RATES] = SAMPLES as [Sample, Sample];
/** The pictures of Prices, as the build draws it, and of the user's copy. */
const PRICES_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 100" fill="none"><rect x="8" y="10" width="6" height="80" fill="#2F8F94"/></svg>';
const MINE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 100" fill="none"><polyline points="8,90 232,10" stroke="#2F8F94"/></svg>';

/** The sample's bundle, as the build packs it: its dagboard, described as it ships, and its snapshot. */
const bundleOf = (sample: Sample) =>
  writeBundle({
    build: '0.0.0-test',
    runtimes: [PYODIDE_PYTHON],
    dagboards: [
      {
        id: sample.id,
        dagboard: fromJson(DagboardSchema, DAGBOARD as JsonValue),
        searchMetadata: { singleValue: { description: `${sample.id}, as it ships` }, multiValue: { tags: { items: sample.tags } } },
        snapshot: create(DagResultsSchema),
      },
    ],
    functions: [],
    data: [],
  });

/** The app's samples/ folder, by file name. */
let files: Map<string, Uint8Array>;
/** The paths the page fetched. */
let fetched: string[];

beforeEach(() => {
  files = new Map([
    ['index.json', new TextEncoder().encode(JSON.stringify({ samples: SAMPLES }))],
    ...SAMPLES.map((sample): [string, Uint8Array] => [sample.bundle, bundleOf(sample)]),
    ['prices.svg', new TextEncoder().encode(PRICES_SVG)],
  ]);
  fetched = [];
  // The app's own samples/, and nothing else
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      fetched.push(url.pathname);
      const body = url.origin === location.origin && url.pathname.startsWith('/samples/') ? files.get(url.pathname.slice('/samples/'.length)) : undefined;
      return body === undefined ? new Response('Not found', { status: 404, statusText: 'Not Found' }) : new Response(body.slice());
    }),
  );
});

const ref = (sample: Sample) => ({ org: '_root', bucket: '_private', id: sample.id });
const buttonsOf = (element: Element | undefined) => [...(element?.querySelectorAll('a, button') ?? [])].map((it) => it.textContent);

/** Each dagboard the workspace holds, by id, with its description. */
async function descriptions() {
  const dagboards = await store.list('mq.dagboard.Dagboard');
  return Object.fromEntries(dagboards.map(({ id, metadata }) => [id, metadata.searchMetadata?.singleValue?.description]));
}

/** Waits until the page is at `pathname`. */
const landsOn = (router: { state: { location: { pathname: string } } }, pathname: string) =>
  eventually(() => expect(router.state.location.pathname).toBe(pathname));

describe('a sample', () => {
  it("opens at its link, as the gallery's cards link it: imported with its snapshot, on its dagboard's URL, which replaces the sample's", async () => {
    const { backend, router } = await openApp('/samples/prices');

    await landsOn(router, '/dagboards/Prices');
    // The sample's URL is gone, so Back doesn't import it again
    expect(router.history.length).toBe(1);
    expect(await descriptions()).toEqual({ Prices: 'Prices, as it ships' });
    expect(await backend.snapshots!.get(ref(PRICES))).not.toBeNull();
    // With the sample's picture, until a save after a compute draws its own
    expect(await backend.snapshots!.preview(ref(PRICES))).toBe(PRICES_SVG);
    expect(fetched.filter((path) => path.endsWith('.zip'))).toEqual(['/samples/prices.zip']);
  });

  it('opens a sample opened before as the user left it', async () => {
    const { backend, router } = await openApp('/samples/prices');
    await landsOn(router, '/dagboards/Prices');
    await backend.dagboardRepository.put(ref(PRICES), DAGBOARD, { singleValue: { description: 'Mine' } });
    await backend.snapshots!.keepPreview(ref(PRICES), MINE_SVG);
    closeApp();

    const reopened = await openApp('/samples/prices');

    await landsOn(reopened.router, '/dagboards/Prices');
    expect(await descriptions()).toEqual({ Prices: 'Mine' });
    expect(await reopened.backend.snapshots!.preview(ref(PRICES))).toBe(MINE_SVG);
  });

  it("starts over from its dagboard's ⋯ once confirmed, replacing the user's copy with the sample as it ships", async () => {
    const { backend, router } = await openApp('/samples/prices');
    await landsOn(router, '/dagboards/Prices');
    // The user's change, which keeps the sample's tags
    await backend.dagboardRepository.put(ref(PRICES), DAGBOARD, { singleValue: { description: 'Mine' }, multiValue: { tags: { items: PRICES.tags } } });
    await backend.snapshots!.keepPreview(ref(PRICES), MINE_SVG);
    closeApp();
    fetched = [];

    const reopened = await openApp('/dagboards/Prices');
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    const item = await find('[data-tour="dagboard-more-start-over"]');
    expect(item.textContent).toBe('Start overBack to the sample as it ships');
    // Cancel keeps it
    await click(item);
    await find('.mantine-Modal-title', 'Start Prices over?');
    await click(await find('.mantine-Modal-content button', 'Cancel'));
    await eventually(() => expect(document.querySelector('.mantine-Modal-content')).toBeNull());
    expect(await descriptions()).toEqual({ Prices: 'Mine' });

    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await click(await find('[data-tour="dagboard-more-start-over"]'));
    await click(await find('.mantine-Modal-content button', 'Start over'));

    await eventually(async () => expect(await descriptions()).toEqual({ Prices: 'Prices, as it ships' }));
    // The picture comes from its own fetch, after the import has written the dagboard
    await eventually(async () => {
      expect(await reopened.backend.snapshots!.get(ref(PRICES))).not.toBeNull();
      expect(await reopened.backend.snapshots!.preview(ref(PRICES))).toBe(PRICES_SVG);
    });
    expect(reopened.router.state.location.pathname).toBe('/dagboards/Prices');
    expect(fetched).toEqual(['/samples/index.json', '/samples/prices.zip', '/samples/prices.svg']);
  });

  it('starts over from unsaved changes too: the page drops them, though the stored copy is the sample as it ships', async () => {
    const { router } = await openApp('/samples/prices');
    await landsOn(router, '/dagboards/Prices');
    // An input added in edit mode, not saved
    await click(await find('[data-tour="dagboard-toolbar-edit"]'));
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await find('[data-tour="save-dashboard-button"]');

    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await click(await find('[data-tour="dagboard-more-start-over"]'));
    await click(await find('.mantine-Modal-content button', 'Start over'));

    await eventually(() => expect(document.querySelector('[data-tour="save-dashboard-button"]')).toBeNull());
    expect(document.querySelector('[data-testid="dagboard-changed-elsewhere"]')).toBeNull();
    expect(await descriptions()).toEqual({ Prices: 'Prices, as it ships' });
  });

  it("has no Start over for a dagboard of the user's own, and reads no index for it", async () => {
    const { backend } = await openApp('/');
    // A sample's name, without the sample's tag
    await backend.dagboardRepository.put(ref(PRICES), DAGBOARD, { singleValue: { description: 'Mine' } });
    closeApp();
    // The welcome reads the index when it loads before closeApp, as it does on a slow runner
    fetched = [];

    await openApp('/dagboards/Prices');
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await find('[data-tour="dagboard-more-duplicate"]');
    expect(document.querySelector('[data-tour="dagboard-more-start-over"]')).toBeNull();
    expect(fetched).toEqual([]);
  });

  it("shows the not-found page for a sample the index lacks, and the error with Try again for one that didn't download", async () => {
    const missing = await openApp('/samples/nowhere');
    await eventually(() => expect(missing.text()).toContain('Page not found'));

    files.delete(RATES.bundle);
    const { router, text } = await openApp('/samples/euro-rates');
    await eventually(() => expect(text()).toContain("This sample didn't open"));
    expect(text()).toContain("The app's samples/euro-rates.zip answered 404 Not Found");
    expect(await descriptions()).toEqual({});
    // All samples loads the gallery, the site's page
    expect((await find('a', 'All samples')).getAttribute('href')).toBe('/samples/');

    files.set(RATES.bundle, bundleOf(RATES));
    await click(await find('button', 'Try again'));

    await landsOn(router, '/dagboards/Euro rates');
    expect(await descriptions()).toEqual({ 'Euro rates': 'Euro rates, as it ships' });
  });

  it('gives the focus back to Try again when the sample fails to download again, so Enter tries once more', async () => {
    files.delete(RATES.bundle);
    const { text } = await openApp('/samples/euro-rates');
    await eventually(() => expect(text()).toContain("This sample didn't open"));
    const first = await find('button', 'Try again');
    first.focus();
    // Answered after the router's wait for a slow page, so it shows its loading page meanwhile
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      return answer(input);
    });

    await click(first);

    const tryAgain = () => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
    // The page that failed again is a new one, with a new button
    await eventually(() => expect([undefined, first]).not.toContain(tryAgain()), 3000);
    await eventually(() => expect(document.activeElement).toBe(tryAgain()), 500);
  });
});

describe('the gallery', () => {
  it.each(['/samples', '/samples/'])("isn't the app's page: %s is the site's", async (path) => {
    const { router, text } = await openApp(path);
    await eventually(() => expect(text()).toContain('Page not found'));
    expect(router.state.matches.at(-1)?.routeId).not.toBe('/_main/_sidebar/samples/$file');
    expect(fetched).toEqual([]);
  });
});

describe('the welcome and the menu', () => {
  it('show the samples in one row, each a link with its picture and title that opens it, above "New here?", and link the gallery, the site\'s page', async () => {
    const { router, loaded } = await openApp('/');
    const tiles = () => [...document.querySelectorAll('[data-testid="sample-tile"]')];
    await eventually(() => expect(tiles()).toHaveLength(2));
    expect(tiles().map((tile) => [tile.getAttribute('href'), tile.textContent, tile.getAttribute('title')])).toEqual([
      ['/samples/prices', 'Prices', 'Made-up prices, with indicators.'],
      ['/samples/euro-rates', 'Euro rates', 'Ten currencies per euro.'],
    ]);
    expect(tiles().map((tile) => tile.querySelector('img')?.getAttribute('src') ?? tile.querySelector('[data-picture]')?.getAttribute('data-picture'))).toEqual([
      '/samples/prices.svg',
      'icon',
    ]);
    expect((await find('main a', 'See all 2 samples')).getAttribute('href')).toBe('/samples/');
    const newHere = await find('h2', 'New here?');
    expect(tiles()[1]!.compareDocumentPosition(newHere) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing is fetched until a sample opens
    expect(fetched).toEqual(['/samples/index.json']);

    // The sidebar's Samples, an icon of the rail on a dagboard's page
    await navigated(router, () => router.navigate({ to: '/dagboards/$dashboardId', params: { dashboardId: '_new' } }));
    const samples = await find('[data-testid="sidebar-rail"] a[aria-label="Samples"]');
    expect(samples.getAttribute('href')).toBe('/samples/');
    await click(samples);

    await eventually(() => expect(loaded).toEqual(['/samples/']));
    expect(router.state.location.pathname).toBe('/dagboards/_new');
  });
});

describe('the request to keep the workspace', () => {
  // What the page asked of the window's StorageManager, which keeps the workspace once asked, if it grants
  let asked: string[];
  let persisted: boolean;
  let grants: boolean;

  /** The window's StorageManager, with persist() unless left out. */
  function defineStorage({ persist = true } = {}) {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        persisted: async () => persisted,
        ...(persist && {
          persist: async () => {
            asked.push('persist');
            persisted ||= grants;
            return persisted;
          },
        }),
        estimate: async () => ({ usage: 1_500_000, quota: 2_000_000_000 }),
      },
    });
  }

  /** Saves a new dagboard as `name`, with an input in it, as the user does on the dagboard page. */
  async function saveNew(router: OpenApp['router'], name: string) {
    await navigated(router, () => router.navigate({ to: '/dagboards/$dashboardId', params: { dashboardId: '_new' } }));
    // Save shows once the dagboard has a change
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await click(await find('[data-tour="save-dashboard-button"]'));
    await typeInto(await find<HTMLInputElement>('input[data-tour="save-dashboard-name-input"]'), name);
    await click(await find('[data-tour="save-dashboard-form-save-button"]'));
    await eventually(async () => expect(Object.keys(await descriptions())).toContain(name));
    // The save ends with the move to the saved dagboard: a navigation before that lands first,
    // and the save then takes the page back here
    await landsOn(router, `/dagboards/${name}`);
  }

  const openSettings = () => openSettingsFromSidebar('storage');
  const row = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent;
  /** Workspace storage's buttons, in Settings' Storage. */
  const keptButtons = () => buttonsOf(document.querySelector('[data-testid="workspace-storage"]') ?? undefined);

  beforeEach(() => {
    asked = [];
    persisted = false;
    grants = true;
    defineStorage();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'storage');
  });

  it("isn't made when a sample opens from the gallery, and is after the tab's first save", async () => {
    const { router } = await openApp('/samples/prices');
    await landsOn(router, '/dagboards/Prices');
    await eventually(() => expect(document.body.textContent).toContain('Upper case'));
    expect(asked).toEqual([]);

    await saveNew(router, 'Mine');
    expect(Object.keys(await descriptions())).toEqual(['Mine', 'Prices']);
    await eventually(() => expect(asked).toEqual(['persist']));

    // Settings' Storage says the browser keeps it now
    await openSettings();
    await eventually(() => expect(row('storage-persisted')).toBe('The browser keeps its copy when storage is low.'));
    expect(document.querySelector<HTMLInputElement>('[data-testid="storage-choice"]')?.value).toBe('This browser');
  });

  it('reaches the window once per tab, though the browser says no', async () => {
    grants = false;
    const { router } = await openApp('/');

    await saveNew(router, 'Mine');
    await eventually(() => expect(asked).toEqual(['persist']));
    await saveNew(router, 'Other');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));

    expect(asked).toEqual(['persist']);
    await openSettings();
    await eventually(() => expect(keptButtons()).toContain('Ask the browser'));
  });

  it('changes nothing in a browser without persist()', async () => {
    defineStorage({ persist: false });
    const error = vi.spyOn(console, 'error');
    const { router } = await openApp('/');

    await saveNew(router, 'Mine');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));

    expect(Object.keys(await descriptions())).toEqual(['Mine']);
    expect(asked).toEqual([]);
    expect(error.mock.calls.flat().join(' ')).not.toContain('keep the workspace');
    await openSettings();
    await eventually(() => expect(row('storage-persisted')).toBe('The browser may clear its copy when storage is low.'));
  });
});
