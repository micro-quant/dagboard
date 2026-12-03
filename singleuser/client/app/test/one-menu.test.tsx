// @vitest-environment jsdom
// The one menu: the sidebar, and no header's main menu on any page. Each of the main menu's
// entries has a home: Make's dialog has a dagboard, a Logic Brick and the conversion of a notebook
// or code; Samples is above the recent ones; Learn more has About, Hide tips or Show tips
// again and the first-app tutorial;
// Settings has Appearance and AI, which the foot's card opens until an AI is set up; the
// dagboard's toolbar has Edit, Graph and Share, and its ⋯ Explain, Duplicate, Reset and Delete
// dagboard, and Share's dialog PDF and the export. On a phone the drawer is the only menu.
// ⌘ + K opens Search and N Make's dialog, which the Keyboard shortcuts page lists.
import { act } from 'react';
import { closeMakeDialog } from '@microquant/app-shell/make/make.ts';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import { drawerShown, isWide, useLeftDrawer, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { useFirstAppStore } from '@microquant/ui-core/core/tips/useFirstAppStore.ts';
import { useTipsStore } from '@microquant/ui-core/core/tips/useTipsStore.ts';
import { describe, expect, it, vi } from 'vitest';
import { APP_SHELL_SLOTS, FRAME_SHELL_SLOTS } from '../src/shell-slots.ts';
import { click, eventually, find, openApp, openSettingsFromSidebar, store, typeInto } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const PRICES = { org: '_root', bucket: '_private', id: 'prices' };

const sidebar = () => document.querySelector<HTMLElement>('[data-testid="sidebar"]');
const header = () => document.querySelector<HTMLElement>('.mantine-AppShell-header');
const toolbar = () => document.querySelector<HTMLElement>("[data-tour='dagboard-toolbar']");
const hrefOf = (element: Element) => element.getAttribute('href')?.split('?')[0];
const mainMenu = () => document.querySelector('[aria-label="Open main menu"]');
/** Make's dialog's choices, once it's open. */
const makeChoices = () =>
  eventually(() => {
    const found = [...document.querySelectorAll('[role="dialog"] [role="radio"]')].map((card) => card.getAttribute('data-make'));
    expect(found.length).toBeGreaterThan(0);
    return found;
  });
const MAKE = ['dagboard', 'logic', 'link', 'input', 'viz'];

/** The open menu's entries, by their titles, without a line under one. */
const menuItems = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.querySelector('.mantine-Menu-itemLabel')?.firstChild?.textContent);
const menuItem = (title: string) =>
  eventually(() => {
    const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.startsWith(title));
    expect(found, title).toBeDefined();
    return found!;
  });

/** Opens the app at the saved dagboard prices. */
async function openPrices() {
  const app = await openApp('/');
  await app.backend.dagboardRepository.put(PRICES, DAGBOARD, { singleValue: { description: 'Prices' } });
  const opened = await openApp('/dagboards/prices?layout=xl');
  await eventually(() => expect(document.body.textContent).toContain('Upper case'));
  return opened;
}

/** A phone's screen. */
function phone() {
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
}

/** Presses a key, as on the element that has the focus. */
async function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, ...init }));
  });
}

describe("the header's main menu", () => {
  // One test for each page, so that no test opens them all
  describe('is on no page', () => {
    it('the home', async () => {
      await openApp('/');
      await find('[data-testid="sidebar"]');
      expect(mainMenu()).toBeNull();
    });

    it('a dagboard', async () => {
      await openPrices();
      await find("[data-tour='dagboard-toolbar']");
      expect(mainMenu()).toBeNull();
    });

    it('a brick, as the rail', async () => {
      await openApp('/bricks/_new');
      await find('[data-testid="sidebar-rail"]');
      expect(mainMenu()).toBeNull();
    });
  });
});

describe('the sidebar', () => {
  it("has Make, whose dialog has a dagboard, a Logic Brick and the conversion of a notebook or code", async () => {
    await openApp('/');
    await click(await find('[data-testid="sidebar-make"]', 'Make'));
    expect(await makeChoices()).toEqual(MAKE);

    await click(await find('[role="dialog"] button', 'Convert a notebook or code'));
    await eventually(() => expect(useOverlayStore.getState().activeOverlay).toMatchObject({ type: 'convertCode' }));
  });

  it("has Samples above the recent ones, which loads the gallery, the site's page", async () => {
    const { router, loaded } = await openApp('/');
    const samples = await find('[data-testid="sidebar"] a', 'Samples');
    const recent = await find('[data-testid="sidebar"] section[aria-label="Dagboards"]');
    expect(samples.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hrefOf(samples)).toBe('/samples/');

    await click(samples);
    await eventually(() => expect(loaded).toEqual(['/samples/']));
    expect(router.state.location.pathname).toBe('/');
  });

  it('has About, Hide tips or Show tips again, as tips are on or off, with what they are, and the tutorial in Learn more', async () => {
    const { router } = await openApp('/');
    // Tips are on for a new user, until hidden, and on again, from the start, with Show tips again
    act(() => useTipsStore.setState({ shown: ['dagboard-view'] }));
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    // Each says what the tips are
    expect((await menuItem('Hide tips')).textContent).toBe('Hide tipsShort tips on the dagboard, edit mode and the brick editors');
    await click(await menuItem('Hide tips'));
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await click(await menuItem('Show tips again'));
    await eventually(() => expect(useTipsStore.getState().shown).toEqual([]));
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await menuItem('Hide tips');
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));

    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await click(await menuItem('About dagboard.ai'));
    // Its page
    await find('[data-testid="about-version"]');

    // The first-app tutorial, on a new dagboard, at once
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await click(await menuItem('Tutorial: build your first app'));
    await eventually(() => expect(router.state.location.pathname).toBe('/dagboards/_new'));
    await eventually(() => expect(useFirstAppStore.getState().status).toBe('running'));
  });

  it("asks before Learn more's tutorial leaves a new dagboard's unsaved changes: Cancel keeps them with no tutorial, Discard changes starts it on an empty dagboard", async () => {
    // With the tutorial neither offered nor asked for yet
    act(() => useFirstAppStore.setState({ status: 'idle', dagboard: undefined, asked: false, offered: true }));
    await openApp('/dagboards/_new');
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await find('[data-tour="save-dashboard-button"]');
    const leaving = () =>
      [...document.querySelectorAll('.mantine-Modal-content')].find((it) => it.textContent?.includes('Leave and discard the unsaved changes?'));
    const answer = (label: string) => click([...leaving()!.querySelectorAll('button')].find((it) => it.textContent === label)!);
    const askForTutorial = async () => {
      await click(await find('[data-testid="sidebar-rail"] button[aria-label="Learn more"]'));
      await click(await menuItem('Tutorial: build your first app'));
      await eventually(() => expect(leaving()).toBeDefined());
    };

    await askForTutorial();
    expect(useFirstAppStore.getState().status).toBe('idle');
    await answer('Cancel');
    await eventually(() => expect(leaving()).toBeUndefined());
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(useFirstAppStore.getState()).toMatchObject({ status: 'idle', asked: false });
    expect(document.querySelector('[data-tour="save-dashboard-button"]')).not.toBeNull();

    await askForTutorial();
    await answer('Discard changes');
    await eventually(() => expect(useFirstAppStore.getState().status).toBe('running'));
    await eventually(() => expect(document.querySelector('[data-tour="save-dashboard-button"]')).toBeNull());
    await find('[data-tour="dagboard-empty"]');
  });

  it("has the Settings, whose dialog has Appearance and AI, and Set up AI's card at the foot until an AI is set up", async () => {
    await openApp('/');
    await find('[data-testid="sidebar"] button', 'Set up AINot set up');
    await openSettingsFromSidebar();
    await find('[data-section="appearance"]');
    await find('[data-section="ai"]');
  });

  it("has Set up AI and a connected local AI app at its foot, and neither in an AI client's frame, where the client is the assistant", () => {
    expect(APP_SHELL_SLOTS.sidebarFoot?.map((item) => item.title)).toEqual(['Set up AI', 'AI app']);
    expect(FRAME_SHELL_SLOTS.sidebarFoot).toEqual([]);
    expect(FRAME_SHELL_SLOTS.sidebarSections).toBe(APP_SHELL_SLOTS.sidebarSections);
  });
});

describe("the dagboard's toolbar", () => {
  it('has the star beside the name, then Edit, Graph, Share, whose dialog has PDF and no export, and ⋯, with Explain, Duplicate, Reset and Delete dagboard', async () => {
    await openPrices();
    const labels = [...toolbar()!.querySelectorAll('button')].map((button) => button.textContent || button.getAttribute('aria-label'));
    expect(labels).toEqual(['Add to favorites', 'Edit', 'Graph', 'Share', 'Full screen', 'More', 'Open AI assistant']);

    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await eventually(() => expect(menuItems()).toEqual(['Explain this dagboard', 'Dagboard settings…', 'Duplicate dagboard', 'Reset dagboard', 'Delete dagboard']));
    // With no AI linked, Explain says what it needs, and opens the assistant's panel, on Link AI
    const explain = await menuItem('Explain this dagboard');
    expect(explain.textContent).toContain('With an AI key');
    await click(explain);
    await eventually(() => expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true));

    await click(await find('[data-tour="dagboard-toolbar-share"]'));
    await find('[data-tour="share-dialog-pdf"]');
    expect(document.querySelector('[data-testid="share-export"]')).toBeNull();
  });

  it('Duplicate saves the dagboard under a name of its own, and opens the copy', async () => {
    const { router } = await openPrices();
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await click(await menuItem('Duplicate dagboard'));
    await find('.mantine-Modal-title', 'Duplicate dagboard');
    const name = await find<HTMLInputElement>('input[data-tour="save-dashboard-name-input"]');
    expect(name.value).toBe('prices copy');

    await typeInto(name, 'prices');
    await click(await find('[data-tour="save-dashboard-form-save-button"]'));
    await eventually(() => expect(document.querySelector('.mantine-Modal-content')?.textContent).toContain('A copy needs a name of its own'));

    await typeInto(name, 'prices copy');
    await click(await find('[data-tour="save-dashboard-form-save-button"]'));
    await eventually(() => expect(decodeURIComponent(router.state.location.pathname)).toBe('/dagboards/prices copy'));
    const saved = await store.list('mq.dagboard.Dagboard');
    expect(saved.map(({ id }) => id).sort()).toEqual(['prices', 'prices copy']);
  });

  it('Duplicate asks before it replaces a copy saved before, and keeps that one until the user chooses Replace it', async () => {
    const { router, backend } = await openPrices();
    const COPY = { ...PRICES, id: 'prices copy' };
    await backend.dagboardRepository.put(COPY, DAGBOARD, { singleValue: { description: 'The first copy' } });
    const description = async () => (await backend.dagboardRepository.get(COPY)).searchMetadata?.singleValue?.description;
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await click(await menuItem('Duplicate dagboard'));
    await find('.mantine-Modal-title', 'Duplicate dagboard');

    await click(await find('[data-tour="save-dashboard-form-save-button"]'));
    await eventually(() =>
      expect(document.querySelector('.mantine-Modal-content')?.textContent).toContain('A dagboard called prices copy exists already.'),
    );
    expect(await description()).toBe('The first copy');

    await click(await find('[data-tour="save-dashboard-form-replace-button"]'));
    await eventually(() => expect(decodeURIComponent(router.state.location.pathname)).toBe('/dagboards/prices copy'));
    await eventually(async () => expect(await description()).not.toBe('The first copy'));
    const saved = await store.list('mq.dagboard.Dagboard');
    expect(saved.map(({ id }) => id).sort()).toEqual(['prices', 'prices copy']);
  });

  it('Save on a new dagboard asks before it replaces the dagboard with the name typed', async () => {
    const { backend: before } = await openPrices();
    const stored = await before.dagboardRepository.get(PRICES);
    const { backend } = await openApp('/dagboards/_new');
    // Save shows once the dagboard has a change
    await click(await find('[data-tour="dagboard-add-floating"]'));
    await click(await find('[data-tour="dagboard-add-input"]'));
    await click(await find('[data-tour="input-widget-card-text-input"]'));
    await click(await find('[data-tour="node-editor-save-button"]'));
    await click(await find('[data-tour="save-dashboard-button"]'));
    await typeInto(await find<HTMLInputElement>('input[data-tour="save-dashboard-name-input"]'), 'prices');

    await click(await find('[data-tour="save-dashboard-form-save-button"]'));
    await eventually(() =>
      expect(document.querySelector('.mantine-Modal-content')?.textContent).toContain('A dagboard called prices exists already.'),
    );
    await find('[data-tour="save-dashboard-form-replace-button"]');
    expect(await backend.dagboardRepository.get(PRICES)).toEqual(stored);
  });

  it("has no star, Duplicate or Delete for a new dagboard, which isn't saved yet", async () => {
    await openApp('/dagboards/_new');
    await click(await find('[data-tour="dagboard-toolbar-more"]'));
    await eventually(() => expect(menuItems()).toEqual(['Explain this dagboard', 'Dagboard settings…', 'Reset dagboard']));
    expect(toolbar()!.querySelector('[data-tour="dagboard-toolbar-star"]')).toBeNull();
  });
});

describe('on a phone', () => {
  it("has the sidebar's sheet as its only menu, from the header's start, with Make and no tutorial, and the robot ends the header", async () => {
    phone();
    await openApp('/');
    await find('[aria-label="Open the menu"]');
    // The home doesn't offer the assistant, so its robot isn't there
    expect([...header()!.querySelectorAll('[aria-label]')].map((it) => it.getAttribute('aria-label'))).toEqual([
      'Open the menu', 'Go Home',
    ]);
    expect(mainMenu()).toBeNull();
    await click(await find('[aria-label="Open the menu"]'));
    expect(useLeftDrawer.getState().sheet).toBe(true);
    expect(sidebar()!.textContent).toContain('Samples');
    await click(await find('[data-testid="sidebar-make"]', 'Make'));
    expect(await makeChoices()).toEqual(MAKE);
    await click(await find('.mantine-Modal-close'));
    await eventually(() => expect(document.querySelector('[role="dialog"] [role="radio"]')).toBeNull());

    // Learn more has no tutorial, which builds in edit mode, which a phone's screen doesn't have
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await menuItem('About dagboard.ai');
    expect(menuItems()).not.toContain('Tutorial: build your first app');
    await press('Escape', {}, document.activeElement ?? document.body);

    await openPrices();
    // The header has the assistant, and ⋯ Full screen below 600 px
    await eventually(() =>
      expect([...header()!.querySelectorAll('[aria-label]')].map((it) => it.getAttribute('aria-label'))).toEqual([
        'Open the menu', 'Go Home', 'Open AI assistant',
      ])
    );
    const labels = [...toolbar()!.querySelectorAll('button')].map((button) => button.textContent || button.getAttribute('aria-label'));
    expect(labels.slice(-2)).toEqual(['Share', 'More']);
    expect(mainMenu()).toBeNull();
  });
});

describe('the shortcuts', () => {
  it('⌘ + K opens Search', async () => {
    // Search listens for the key once its chunk has loaded, which in a test can take longer than the
    // sidebar takes to show: loaded first, as it is by the time a user reaches for the key
    await import('@microquant/ui-core/core/overlays/spotlight/AppSpotlight.tsx');
    await openApp('/');
    await find('[data-testid="sidebar"]');
    await press('k', { ctrlKey: true });
    const input = await find('input[placeholder="Search..."]');
    // Closed again, as a dialog over the page that the next tests' N would wait under
    await press('Escape', {}, input);
    await eventually(() => expect(document.querySelector('.mantine-Spotlight-content')).toBeNull());
  });

  it("N opens Make's dialog, but not while the focus is in a field or a code editor", async () => {
    await openApp('/');
    await find('[data-testid="sidebar"]');
    const field = document.body.appendChild(document.createElement('input'));
    try {
      field.focus();
      await press('n', {}, field);
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(document.querySelector('[role="dialog"] [role="radio"]')).toBeNull();
    } finally {
      field.remove();
    }

    // Monaco types through Chromium's EditContext in a div that is neither a field nor
    // content-editable, and the editor keeps the key
    const editor = document.body.appendChild(document.createElement('div'));
    editor.className = 'monaco-editor';
    const editContext = editor.appendChild(document.createElement('div'));
    editContext.className = 'native-edit-context';
    editContext.tabIndex = 0;
    try {
      editContext.focus();
      const typed = new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true });
      await act(async () => void editContext.dispatchEvent(typed));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(document.querySelector('[role="dialog"] [role="radio"]')).toBeNull();
      expect(typed.defaultPrevented).toBe(false);
    } finally {
      editor.remove();
    }

    await press('n');
    expect(await makeChoices()).toEqual(MAKE);
  });

  it('N does nothing while a menu is open, which would stay over Make', async () => {
    await openApp('/');
    // Make's dialog as a new tab has it, closed
    act(() => closeMakeDialog());
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await menuItem('Keyboard shortcuts');
    const menu = document.querySelector('[role="menu"]')!;
    await press('n', {}, menu.contains(document.activeElement) ? document.activeElement! : menu);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('[role="dialog"] [role="radio"]')).toBeNull();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await press('Escape', {}, document.activeElement ?? document.body);
    await eventually(() => expect(document.querySelector('[role="menu"]')).toBeNull());
    await press('n');
    expect(await makeChoices()).toEqual(MAKE);
  });

  it('N opens it from the rail too', async () => {
    await openApp('/dagboards/_new');
    await find('[data-testid="sidebar-rail"]');
    await press('n');
    expect(await makeChoices()).toEqual(MAKE);
  });

  it('are listed on the Keyboard shortcuts page, by where they work, with the keys of this computer', async () => {
    await openApp('/');
    await click(await find('[data-testid="sidebar"] button', 'Learn more'));
    await click(await menuItem('Keyboard shortcuts'));
    const groups = await eventually(() => {
      const found = [...document.querySelectorAll('[aria-labelledby="shortcuts-title"] section')].map((section) => [
        section.querySelector('h2')?.textContent,
        [...section.querySelectorAll('tbody tr')].map((row) => [
          row.querySelector('[data-shortcut-keys]')?.textContent,
          row.querySelector('[data-shortcut-action]')?.textContent,
        ]),
      ]);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    // Every key the app has, as nothing else shows them, as on Windows and Linux, which jsdom's
    // browser says it runs on: ⌘ is Ctrl there
    expect(groups.slice(0, 4)).toEqual([
      ['Everywhere', [['Ctrl + K', 'Search'], ['N', 'Make']]],
      ['Dagboards', [['Ctrl + S', 'Save'], ['Ctrl + Z', 'Revert'], ['Tab', 'Next tab']]],
      ['Brick editor', [['Ctrl + S', 'Save'], ['Ctrl + R', 'Run']]],
      ['Assistant', [['Ctrl + I', 'Assistant'], ['Enter', 'Send']]],
    ]);
    // Last, the code editor's own keys, which the list of its keys in the editor names too
    const [title, rows] = groups.at(-1) as [string, string[][]];
    expect(title).toBe('Code editor');
    expect(rows.map(([keys]) => keys)).toEqual(['Ctrl + M', 'F8', 'Shift + F8', 'Ctrl + F', 'Ctrl + Space', 'Ctrl + G', 'Alt + Z', 'F1', 'Escape', 'Alt + F1']);
    expect(groups).toHaveLength(5);
  });

  it('are found on the Keyboard shortcuts page by the words of what they do, or their keys', async () => {
    await openApp('/shortcuts');
    const filter = await find<HTMLInputElement>('[data-testid="shortcuts-filter"]');
    const shown = () =>
      [...document.querySelectorAll('[aria-labelledby="shortcuts-title"] section')].map((section) => [
        section.querySelector('h2')?.textContent,
        [...section.querySelectorAll('[data-shortcut-action]')].map((action) => action.textContent),
      ]);
    await typeInto(filter, 'tab');
    await eventually(() =>
      expect(shown()).toEqual([
        ['Dagboards', ['Next tab']],
        ['Code editor', ['Makes Tab move the focus out of the code editor, rather than indent, until you press it again.']],
      ]),
    );
    await typeInto(filter, 'run');
    await eventually(() => expect(shown()).toEqual([['Brick editor', ['Run']]]));
    await typeInto(filter, 'f8');
    await eventually(() =>
      expect(shown()).toEqual([['Code editor', ['Go to the next problem in the code', 'Go to the previous problem in the code']]]),
    );
    await typeInto(filter, 'nothing like this');
    await eventually(() => expect(shown()).toEqual([]));
    expect(document.querySelector('[aria-labelledby="shortcuts-title"] [role="status"]')?.textContent).toBe('No shortcut matches "nothing like this".');
  });
});
