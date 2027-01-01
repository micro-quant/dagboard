// @vitest-environment jsdom
// The samples on the app's harness, with a fixture index of two samples and their
// bundles in the app's samples/: opening a sample at its link, which imports it with its snapshot
// and lands on its dagboard's URL; a sample opened before, which keeps the user's dagboard, and its
// ⋯'s Start over, which replaces it once confirmed, and only a sample's dagboard has; a sample
// the index lacks, a failed download, and its Try again, which keeps the focus when it fails again;
// each sample's picture, which its dagboard keeps when the import writes it; the welcome's row of
// samples, and its and the menu's links to the gallery, the site's page, which the app's router has
// no page of; and the request that the browser keep the workspace, which changes nothing in a
// browser without persist(). gallery.slow.test.tsx has the request's long journeys, of two saves
// each, on the same fixtures (gallery-fixtures.ts).
import { click, closeApp, eventually, find, openApp } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  bundleOf, DAGBOARD, defineStorage, descriptions, fetched, files, landsOn, MINE_SVG, openStorageSettings, PRICES, PRICES_SVG, RATES, ref, row, saveNew, storage, withStorage,
} from './gallery-fixtures.ts';

// jsdom's page has its own Uint8Array, and fflate, which zips bundles, tells a file's bytes from a
// folder by instanceof, so the page gets Node's, as in bundles.slow.test.tsx
vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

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
    fetched.length = 0;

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
    const { backend } = await openApp('/~');
    // A sample's name, without the sample's tag
    await backend.dagboardRepository.put(ref(PRICES), DAGBOARD, { singleValue: { description: 'Mine' } });
    closeApp();
    // The welcome reads the index when it loads before closeApp, as it does on a slow runner
    fetched.length = 0;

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
    const { router, loaded } = await openApp('/~');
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
  withStorage();

  it('changes nothing in a browser without persist()', async () => {
    defineStorage({ persist: false });
    const error = vi.spyOn(console, 'error');
    const { router } = await openApp('/~');

    await saveNew(router, 'Mine');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));

    expect(Object.keys(await descriptions())).toEqual(['Mine']);
    expect(storage.asked).toEqual([]);
    expect(error.mock.calls.flat().join(' ')).not.toContain('keep the workspace');
    await openStorageSettings();
    await eventually(() => expect(row('storage-persisted')).toBe('The browser may clear its copy when storage is low.'));
  });
});
