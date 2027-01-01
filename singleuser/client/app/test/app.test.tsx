// @vitest-environment jsdom
// The app on the monoserver: its first page replaces index.html's splash, its
// routes open what the workspace holds, a dagboard's with the toolbar, its links name no
// org, the appearance it saves is the one it reads back, and its branding is always dagboard.ai's,
// whatever an appearance stores.
import { click, closeApp, eventually, find, openApp, openSettingsFromSidebar, store } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { ROOT_ORG } from '@microquant/contracts/names';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { defaultValuesOf } from '@microquant/ui-core/core/appearance/default-values.ts';
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import { brandSplashHtml, SPLASH_ID } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { describe, expect, it, vi } from 'vitest';
import { APP_APPEARANCE } from '../src/appearance.ts';
import { APP_MARK } from '../src/brand-mark.ts';

// A dagboard with two tabs, whose brick the workspace doesn't have
const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: '_root', bucket: '_private', id: 'prices' };

/** The path of every link on the page, without its search params. */
const links = () => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!.split('?')[0]!);

describe('a first visit', () => {
  it('loads the default user settings from a new workspace, and logs no error', async () => {
    const error = vi.spyOn(console, 'error');

    await openApp('/~');
    await eventually(() => expect(queryClient.getQueryState(['user-settings'])?.status).toBe('success'));

    // React's warnings of an update outside act() are the test's, not the app's
    expect(error.mock.calls.filter(([message]) => !String(message).includes('not wrapped in act'))).toEqual([]);
  });

  it("replaces index.html's splash with the first page", async () => {
    document.body.insertAdjacentHTML('afterbegin', brandSplashHtml(APP_MARK));

    await openApp('/~');

    await eventually(() => expect(document.getElementById(SPLASH_ID)).toBeNull());
    expect(document.querySelector('[data-testid="sidebar"]')).not.toBeNull();
  });
});

describe('the dagboard routes', () => {
  it('open a dagboard of the workspace by its URL', async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    const { router } = await openApp('/dagboards/prices?layout=xl');
    await eventually(() => expect(document.body.textContent).toContain('Upper case'));
    expect(router.state.location.pathname).toBe('/dagboards/prices');
  });

  it("show ui-core's dagboard toolbar, which the app's shell turns on", async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    await openApp('/dagboards/prices?layout=xl');
    const toolbar = await find("[data-tour='dagboard-toolbar']");
    // The name's star first; Full screen has only its icon, as ⋯ has, and
    // the header's assistant ends it, in the sidebar's place, which is the one menu
    expect([...toolbar.querySelectorAll('button')].map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual([
      'Add to favorites', 'Edit', 'Graph', 'Share', 'Full screen', 'More', 'Open AI assistant',
    ]);
    // Home, with no org in front
    expect(toolbar.querySelector("[data-tour='dagboard-toolbar-home']")!.getAttribute('href')).toBe('/~');
    expect(toolbar.textContent).toContain('prices');
  });

  it('show NoDagboardFound for a dagboard the workspace lacks, naming no org', async () => {
    const { text } = await openApp('/dagboards/missing');
    await eventually(() => expect(text()).toContain('missing not found'));
    expect(text()).not.toMatch(/_private|_root/);
    expect(text()).not.toContain('Invalid permissions');
  });

  it("open a published source's dagboard under its URI, and say when it isn't there", async () => {
    const { text, router } = await openApp('/github.com/acme/rates/dagboards/FX');
    await eventually(() => expect(text()).toContain('FX not found'));
    expect(router.state.location.pathname).toBe('/github.com/acme/rates/dagboards/FX');
  });

  it("show ui-core's not-found page for any other path", async () => {
    const { text } = await openApp('/_root/dashboards');
    await eventually(() => expect(text()).toMatch(/not found/i));
  });

  it("redirect the root, which is the site's landing page on the host, to the home, with its query", async () => {
    const { router } = await openApp('/?settings=appearance');
    await eventually(() => expect(router.state.location.pathname).toBe('/~'));
    expect(router.state.location.search).toMatchObject({ settings: 'appearance' });
    expect(router.history.length).toBe(1);
  });

  it('redirect the earlier paths, which named _private and _root, to the pages, with their query', async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    for (const [earlier, page] of [
      ['/dashboards', '/dagboards'],
      ['/dashboards/_private/prices?layout=xl', '/dagboards/prices?layout=xl'],
      ['/functions/_private/_new', '/bricks/_new'],
      ['/functions/brickutils/txt.uppercase', '/microquant/brickutils/bricks/txt.uppercase'],
      ['/functions/_root.lib/brickutils/txt.uppercase', '/microquant/brickutils/bricks/txt.uppercase'],
    ] as const) {
      const { router } = await openApp(earlier);
      await eventually(() => expect(router.state.location.href).toBe(page));
      closeApp();
    }
  });
});

describe("the browser tab's title", () => {
  it("names each page before the app's name, which a screen reader says as the page opens", async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    await openApp('/dagboards/prices?layout=xl');
    await eventually(() => expect(document.title).toBe('prices · dagboard.ai'));
    closeApp();

    const titles: Record<string, string> = {
      '/dagboards': 'Dagboards · dagboard.ai',
      '/shortcuts': 'Keyboard shortcuts · dagboard.ai',
      // Named once where the page's own name says it
      '/about': 'About dagboard.ai',
    };
    for (const [path, title] of Object.entries(titles)) {
      await openApp(path);
      await eventually(() => expect(document.title, path).toBe(title));
      closeApp();
    }
  });

  it('names a page that reports a problem by its heading, as the others are', async () => {
    const titles: Record<string, string> = {
      '/nothing/here': 'Page not found · dagboard.ai',
      '/bricks/no-such-brick': 'Page not found · dagboard.ai',
      '/dagboards/no-such-dagboard': 'no-such-dagboard not found · dagboard.ai',
      '/open': "This link doesn't open anything · dagboard.ai",
    };
    for (const [path, title] of Object.entries(titles)) {
      await openApp(path);
      await eventually(() => expect(document.title, path).toBe(title));
      closeApp();
    }

    // Going there from a page doesn't keep that page's title
    const { router } = await openApp('/shortcuts');
    await eventually(() => expect(document.title).toBe('Keyboard shortcuts · dagboard.ai'));
    await router.navigate({ to: '/nothing/here' });
    await eventually(() => expect(document.title).toBe('Page not found · dagboard.ai'));
  });
});

describe('a page opened from another', () => {
  const arrival = () => document.querySelector('[data-testid="page-arrival"]');

  it("is said by its title, which a screen reader doesn't say as a script changes it", async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    await openApp('/dagboards');
    await eventually(() => expect(document.title).toBe('Dagboards · dagboard.ai'));
    // The first page's title is the browser's to say
    expect(arrival()?.getAttribute('role')).toBe('status');
    expect(arrival()?.textContent).toBe('');

    await click(await find<HTMLAnchorElement>('main a[href^="/dagboards/prices"]'));

    await eventually(() => expect(arrival()?.textContent).toBe('prices · dagboard.ai'));
  });

  it('is said for each page it goes to, and not for a change of its search alone', async () => {
    const { router } = await openApp('/shortcuts');
    await eventually(() => expect(document.title).toBe('Keyboard shortcuts · dagboard.ai'));
    await router.navigate({ to: '/dagboards' });
    await eventually(() => expect(arrival()?.textContent).toBe('Dagboards · dagboard.ai'));
    await router.navigate({ to: '/shortcuts' });
    await eventually(() => expect(arrival()?.textContent).toBe('Keyboard shortcuts · dagboard.ai'));
    await router.navigate({ to: '/dagboards' });
    await eventually(() => expect(arrival()?.textContent).toBe('Dagboards · dagboard.ai'));

    await router.navigate({ to: '/dagboards', search: { layout: 'xl' } as never });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(arrival()?.textContent).toBe('Dagboards · dagboard.ai');
  });

  it('is said for an address the app has no page at, which shows inside the layout as every page does', async () => {
    // A path no route has, a brick's page whose brick isn't there, and an earlier path to no brick
    for (const path of ['/nothing/here', '/bricks/no-such-brick', '/functions/no-such-brick']) {
      const { router } = await openApp('/shortcuts');
      await eventually(() => expect(document.title).toBe('Keyboard shortcuts · dagboard.ai'));
      await router.navigate({ to: path as never });

      await eventually(() => expect(arrival()?.textContent, path).toBe('Page not found · dagboard.ai'));
      expect(document.querySelector('main h1')?.textContent, path).toBe('Page not found');
      // The sidebar stays, to go on from
      expect(document.querySelector('[data-testid="sidebar"], [data-testid="sidebar-rail"]'), path).not.toBeNull();
      closeApp();
    }
  });
});

describe("the app's links", () => {
  it('name no org: the list links to /dagboards/<id>, under its bucket alone', async () => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    closeApp();

    await openApp('/dagboards');
    await find('.dashboard-card');
    await eventually(() => expect(links()).toContain('/dagboards/prices'));
    // The list groups its dagboards by bucket alone, with no group for the org, each named by its source
    await eventually(() => expect([...document.querySelectorAll('.mantine-Accordion-control')].map((control) => control.textContent)).toEqual(['Workspace']));
    // The sidebar's and the list's links are the app's own paths, with no org in front, Samples' too
    for (const href of links()) {
      expect(new URL(href, 'https://app.invalid').pathname.split('/')[1], href).toMatch(/^(|~|dagboards|bricks|samples)$/);
    }
  });

  // Titles that come in unchecked, from a backup, a source or the MCP endpoint. Not # and a
  // digit, which the open-source export reads as an issue's number and rewrites
  it.each([
    ['Sales #A', '/dagboards/Sales%20%23A'],
    ['What if?', '/dagboards/What%20if%3F'],
    ['50% off', '/dagboards/50%25%20off'],
  ])('open the dagboard %j from the list, whose link encodes its title', async (id, href) => {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put({ ...PRICES, id }, DAGBOARD, { singleValue: { description: id } });
    closeApp();

    const { router, text } = await openApp('/dagboards');
    await find('.dashboard-card');
    const link = await eventually(() => {
      const found = [...document.querySelectorAll('.dashboard-card a[href], a.dashboard-card[href]')].find((a) => a.getAttribute('href')!.split('?')[0] === href);
      expect(found, links().join(', ')).toBeDefined();
      return found!;
    });
    await click(link);

    await eventually(() => expect(text()).toContain('Upper case'));
    expect(router.state.matches.at(-1)?.params).toMatchObject({ dashboardId: id });
  });
});

describe('the appearance', () => {
  it("is saved from Settings' Appearance to the workspace, and read back by a new tab", async () => {
    await openApp('/dagboards');
    await openSettingsFromSidebar('appearance');
    // The Settings dialog at Appearance, whose button opens its editor in the section's place, and
    // not in the right sidebar, which is the assistant's
    await click(await find('button', 'Customize'));
    await find('.mantine-Modal-content [data-testid="appearance-editor"]');

    // The Borders section's Show borders
    const borders = await find<HTMLInputElement>('input[data-tour="form-showBorders"]');
    expect(borders.checked).toBe(true);
    await click(borders);
    await click(await find('button', 'Save'));
    await eventually(async () =>
      expect(await store.list('mq.settings.Appearance')).toEqual([
        expect.objectContaining({ id: 'studio.settings' }),
      ]),
    );
    closeApp();
    // Not from the copy the browser keeps, but from the workspace
    localStorage.clear();

    await openApp('/dagboards');
    await openSettingsFromSidebar('appearance');
    await click(await find('button', 'Customize'));
    await eventually(() => expect(document.querySelector<HTMLInputElement>('input[data-tour="form-showBorders"]')?.checked).toBe(false));
  });
});

describe('the branding, which is always dagboard.ai\'s', () => {
  // A name and logos stored, as studio's appearance or an earlier app's has them
  const BRANDED = {
    name: 'Acme',
    lightModeLogov2: { typeRef: 'image/png', value: 'bGlnaHQ=' },
    darkModeLogov2: { typeRef: 'image/png', value: 'ZGFyaw==' },
  };

  /** A workspace with the dagboard and an appearance saved with `BRANDED`, with no copy in the browser. */
  async function seedBranded() {
    const { backend } = await openApp('/~');
    await backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
    await backend.settingsRepository.saveAppearance(ROOT_ORG, { styles: { ...defaultValuesOf(APP_APPEARANCE.fields), ...BRANDED } as never });
    closeApp();
    localStorage.clear();
  }

  it("shows dagboard.ai's name and logo in the header, the tab's title and the report's footer, whatever is stored", async () => {
    await seedBranded();

    await openApp('/dagboards');
    const logo = await find<HTMLImageElement>('[data-testid="sidebar"] img');
    // The app shows once the stored appearance is read, since the browser kept no copy of it
    expect(logo.getAttribute('alt')).toBe('dagboard.ai');
    expect(logo.getAttribute('src')).toMatch(/logo-(light|dark)\.svg$/);
    expect(document.querySelector('img[src^="data:"]')).toBeNull();
    expect(document.title).toBe('Dagboards · dagboard.ai');
    closeApp();

    await openApp('/dagboards/prices?layout=report');
    const footer = await find('.report-print-footer');
    expect(footer.textContent).toContain('Made with dagboard.ai');
    expect(footer.textContent).not.toContain('Acme');
  });

  it('has an editor of colors and fonts, with no name or logo, which keeps the stored ones as they are', async () => {
    await seedBranded();

    const { backend } = await openApp('/dagboards');
    await openSettingsFromSidebar('appearance');
    const section = await find('.mantine-Modal-content');
    expect(section.textContent).toContain('Colors and fonts');
    expect(section.textContent).toContain("The app's colors, fonts, borders and charts.");
    expect(section.textContent).not.toContain('Branding');

    await click(await find('button', 'Customize'));
    const editor = await find('.mantine-Modal-content [data-testid="appearance-editor"]');
    expect(editor.textContent).not.toMatch(/Branding|Logo/);
    expect(editor.querySelector('[data-tour="form-name"]')).toBeNull();
    // Saving another setting keeps the stored name and logos
    await click(await find<HTMLInputElement>('input[data-tour="form-showBorders"]'));
    await click(await find('button', 'Save'));
    await eventually(async () =>
      expect(await backend.settingsRepository.getAppearance(ROOT_ORG)).toMatchObject({ styles: { ...BRANDED, showBorders: false } }),
    );
  });
});
