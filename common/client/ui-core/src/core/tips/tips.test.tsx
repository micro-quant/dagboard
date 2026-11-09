// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
// The first-use tips: the host shows each set once, on its trigger, over a page that holds
// the triggers and renders the anchors a test names, with the user settings in a fake repository.
import { act, forwardRef, useState, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend } from '../backend/fake-backend.ts';
import {
  drawerShown,
  isWide,
  useRightDrawer,
} from '../layouts/main-layout/drawers/drawer-store.ts';
import { OVER_THE_PAGE } from '../../dashboards/toolbar/useFullView.ts';
import MenuDrawer from '../layouts/main-layout/drawers/MenuDrawer.tsx';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { queryClient } from '../utils/queryClient.tsx';
import { fillField } from './anchors.ts';
import { drawerBoxes } from './placement.ts';
import { TIP_SETS, TIPS, tipsOf, type TipSetId } from './tip-sets.ts';
import TipsHost from './TipsHost.tsx';
import { useFirstAppStore } from './useFirstAppStore.ts';
import { useTipSetTrigger, useTipsStore } from './useTipsStore.ts';

// Iconify fetches icons over the network, so an icon is an empty svg, which names the assistant's
// robot
vi.mock('@iconify/react', async () => {
  const { ASSISTANT_ICON } = await import(
    '@microquant/ui-kit/core/utils/constants.ts'
  );
  return {
    Icon: forwardRef(function Icon({ icon }: { icon: unknown }) {
      return <svg data-icon={icon === ASSISTANT_ICON ? 'assistant' : ''} />;
    }),
  };
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope with no orgs, as the single-user edition provides it
const NO_ORGS: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

// The edition's assistant, which can take questions or needs a key first
const SETUP_DIALOG = { title: 'Link AI', Form: () => null };
const READY: ShellSlots = {
  assistantSetup: {
    useReady: () => true,
    Setup: () => null,
    dialog: SETUP_DIALOG,
  },
};
const NO_KEY: ShellSlots = {
  assistantSetup: {
    useReady: () => false,
    Setup: () => null,
    dialog: SETUP_DIALOG,
  },
};
// An edition shown in an AI client's frame, where the client is the assistant
const NO_ASSISTANT: ShellSlots = { ...READY, assistant: false };

let container: HTMLDivElement;
let root: Root;
// The user settings as the repository keeps them
let stored: UserSettingsJson;

beforeEach(() => {
  // a wide screen
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  // The menu's scroll area watches its size
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  stored = {};
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  queryClient.clear();
  useTipsStore.setState({
    requests: {},
    shown: [],
    explainDagboard: undefined,
  });
  useFirstAppStore.setState({ shows: false });
  useRightDrawer.setState({ state: 'closed', sheet: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The page: the anchors it renders, by their `data-tour`, and the sets whose triggers it holds. */
interface Page {
  anchors: string[];
  triggers: TipSetId[];
  /** The anchors it renders hidden. */
  hidden?: string[];
  /** Whether it has the open main menu too. */
  menu?: boolean;
}

function Trigger({ set }: { set: TipSetId }) {
  useTipSetTrigger(set);
  return null;
}

function PageContent({ anchors, triggers, hidden = [], menu }: Page) {
  return (
    <>
      <input aria-label="Ticker" />
      {anchors.map((anchor) => (
        <button
          key={anchor}
          data-tour={anchor}
          style={hidden.includes(anchor) ? { display: 'none' } : undefined}
        >
          {anchor}
        </button>
      ))}
      {triggers.map((set) => (
        <Trigger key={set} set={set} />
      ))}
      {menu && <MenuDrawer />}
      <TipsHost />
    </>
  );
}

/** Renders the page with the providers an edition's root mounts, as a new tab would open it. */
async function renderPage(page: Page, slots: ShellSlots = READY) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <PageContent {...page} /> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  const backend = fakeBackend({
    settingsRepository: {
      getUserSettings: async () => stored,
      saveUserSettings: async (_org, _bucket, settings) => {
        stored = settings;
      },
    },
  });
  // Loaded before it renders: once it shows a page, a load waits for React to render, which act()
  // holds back until its callback ends
  await router.load();
  await render(
    <BackendProvider backend={backend}>
      <ShellSlotsProvider slots={slots}>
        <RouterProvider router={router} />
      </ShellSlotsProvider>
    </BackendProvider>
  );
}

async function render(children: ReactNode) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={NO_ORGS}>{children}</TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
}

/** A reload: the tab forgets what it showed and what it read. */
async function reload(page: Page, slots?: ShellSlots) {
  act(() => root.unmount());
  queryClient.clear();
  useTipsStore.setState({ requests: {}, shown: [] });
  root = createRoot(container);
  await renderPage(page, slots);
}

// Lets the page render and the host's timers fire, within act
const settle = (ms = 400) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function waitFor(check: () => void, timeout = 2000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    await settle(50);
    try {
      check();
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
    }
  }
}

const popover = () => document.querySelector<HTMLElement>('[data-tip-set]');
const shownTip = () =>
  popover() && {
    set: popover()!.getAttribute('data-tip-set'),
    title: document.getElementById(popover()!.getAttribute('aria-labelledby')!)
      ?.textContent,
  };
const shownText = () =>
  popover() &&
  document.getElementById(popover()!.getAttribute('aria-describedby')!)
    ?.textContent;
const button = (name: string) =>
  [...(popover()?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent === name
  );
const click = async (element: HTMLElement | undefined) => {
  expect(element).toBeDefined();
  await act(async () => element!.click());
};
const press = async (key: string, shiftKey = false) => {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })
    );
  });
};
/** The main menu's item `title`, if it's there. */
const menuItem = (title: string) =>
  container.querySelector<HTMLElement>(`[data-tour="main-menu-${title}"]`);
/** The user settings as kept, with the sets seen. */
const seen = (seenTips: string[]): UserSettingsJson =>
  ({ siteAppearance: { styles: { seenTips } } }) as UserSettingsJson;
/** A dialog that's open, as Mantine renders one, with the anchors given, by their `data-tour`. */
function dialogWith(anchors: string[]): HTMLElement {
  const dialog = document.createElement('div');
  dialog.className = 'mantine-Modal-content';
  for (const anchor of anchors) {
    const control = document.createElement('div');
    control.dataset.tour = anchor;
    dialog.append(control);
  }
  document.body.append(dialog);
  return dialog;
}

const storedStyles = () =>
  stored.siteAppearance?.styles as Record<string, unknown> | undefined;

const VIEW: Page = {
  anchors: ['dagboard-inputs', 'dagboard-refresh', 'Open settings'],
  triggers: ['dagboard-view'],
};

describe('the first-use tips', () => {
  it('show a set once, on its trigger, and never again, a reload included', async () => {
    await renderPage({ ...VIEW, triggers: [] });
    await settle();
    expect(popover()).toBeNull();

    await reload(VIEW);
    await waitFor(() =>
      expect(shownTip()).toEqual({
        set: 'dagboard-view',
        title: 'Inputs change the results',
      })
    );
    // seen as soon as it shows
    await waitFor(() =>
      expect(storedStyles()?.seenTips).toEqual(['dagboard-view'])
    );
    await click(button('Next'));
    expect(shownTip()?.title).toBe('Refresh');
    await click(button('Next'));
    await click(button('Next'));
    expect(shownTip()?.title).toBe('Report and PDF');
    expect(button('Next')).toBeUndefined();
    await click(button('Got it'));
    expect(popover()).toBeNull();

    await reload(VIEW);
    await settle();
    expect(popover()).toBeNull();

    // another set shows on its own trigger, and is seen too
    await reload({
      anchors: ['monaco-editor', 'function-run', 'function-save'],
      triggers: ['brick-editor'],
    });
    await waitFor(() =>
      expect(shownTip()).toEqual({ set: 'brick-editor', title: 'handle()' })
    );
    await waitFor(() =>
      expect(storedStyles()?.seenTips).toEqual([
        'dagboard-view',
        'brick-editor',
      ])
    );
  });

  it('close a set when its trigger lets go, and show the next set whose trigger holds', async () => {
    await renderPage({
      anchors: ['dagboard-inputs', 'dagboard-add-floating'],
      triggers: ['dagboard-view', 'dagboard-edit'],
    });
    // the sets in their order, one at a time
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
    await settle();
    expect(shownTip()?.set).toBe('dagboard-view');

    // the page lets go of the view's trigger, as when the user goes into edit mode
    act(() => useTipsStore.getState().release('dagboard-view'));
    await waitFor(() =>
      expect(shownTip()).toEqual({
        set: 'dagboard-edit',
        title: 'Add',
      })
    );
    await click(button('Got it'));

    // and holds it again, as when the user goes back to the view: it was seen
    act(() => useTipsStore.getState().request('dagboard-view'));
    await settle();
    expect(popover()).toBeNull();
    await waitFor(() =>
      expect(storedStyles()?.seenTips).toEqual([
        'dagboard-view',
        'dagboard-edit',
      ])
    );
  });

  it("show a dialog's set over the page's, which waits under the dialogs and comes back where it stopped once they close, over the dialog, until another dialog opens over it", async () => {
    await renderPage({
      anchors: ['dagboard-add-floating', 'output-panel-0'],
      triggers: ['dagboard-edit'],
    });
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-edit'));
    expect(popover()!.style.zIndex).toBe('199');
    // No taller than the window, as with large text: it scrolls instead
    expect(popover()!.style.maxHeight).toBe('calc(100dvh - 32px)');
    expect(popover()!.style.overflowY).toBe('auto');
    await click(button('Next'));
    expect(shownTip()?.title).toBe('Layout');

    // the brick picker opens
    const picker = dialogWith(['brick-picker-select']);
    let editor: HTMLElement | undefined;
    act(() => useTipsStore.getState().request('brick-picker'));
    try {
      await waitFor(() =>
        expect(shownTip()).toEqual({ set: 'brick-picker', title: 'Pick a brick' })
      );
      expect(popover()!.style.zIndex).toBe('250');

      // and the brick's editor over it, whose inputs show and whose outputs' tab and Save don't
      editor = dialogWith(['node-editor-selected-node-text', 'node-editor-inputs']);
      act(() => useTipsStore.getState().request('logic-brick-editor'));
      await waitFor(() =>
        expect(shownTip()).toEqual({
          set: 'logic-brick-editor',
          title: 'The brick',
        })
      );
      await click(button('Next'));
      expect(shownTip()?.title).toBe('Linked or fixed inputs');
      expect(button('Next')).toBeUndefined();
      await waitFor(() =>
        expect(storedStyles()?.seenTips).toEqual([
          'dagboard-edit',
          'brick-picker',
          'logic-brick-editor',
        ])
      );

      // the editor's tips are done, and the page's set waits under it
      await click(button('Got it'));
      await settle();
      expect(popover()).toBeNull();

      // the editor closes, and the picker with it: the page's set comes back where it stopped
      editor.remove();
      picker.remove();
      act(() => {
        useTipsStore.getState().release('logic-brick-editor');
        useTipsStore.getState().release('brick-picker');
      });
      await waitFor(() =>
        expect(shownTip()).toEqual({ set: 'dagboard-edit', title: 'Layout' })
      );
      expect(popover()!.style.zIndex).toBe('199');
    } finally {
      editor?.remove();
      picker.remove();
    }
  });

  it("wait under any dialog, one with no tips of its own too, and not start a page's set under one", async () => {
    const dialog = dialogWith([]);
    try {
      await renderPage({
        anchors: ['dagboard-add-floating', 'output-panel-0'],
        triggers: ['dagboard-edit'],
      });
      await settle();
      expect(popover()).toBeNull();

      dialog.remove();
      await waitFor(() =>
        expect(shownTip()).toEqual({ set: 'dagboard-edit', title: 'Add' })
      );
      await click(button('Next'));

      // a dialog opens, such as Link AI's, and closes
      document.body.append(dialog);
      await waitFor(() => expect(popover()).toBeNull());
      await settle();
      expect(popover()).toBeNull();
      dialog.remove();
      await waitFor(() =>
        expect(shownTip()).toEqual({ set: 'dagboard-edit', title: 'Layout' })
      );

      // and once more, while the user leaves edit mode: the set closes
      document.body.append(dialog);
      await waitFor(() => expect(popover()).toBeNull());
      act(() => useTipsStore.getState().release('dagboard-edit'));
      dialog.remove();
      await settle();
      expect(popover()).toBeNull();
      act(() => useTipsStore.getState().request('dagboard-edit'));
      await settle();
      expect(popover()).toBeNull();
    } finally {
      dialog.remove();
    }
  });

  it('wait while the first-app tutorial shows, and close a set as it starts', async () => {
    act(() => useFirstAppStore.setState({ shows: true }));
    await renderPage({
      anchors: ['dagboard-add-floating'],
      triggers: ['dagboard-edit'],
    });
    await settle();
    expect(popover()).toBeNull();

    act(() => useFirstAppStore.setState({ shows: false }));
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-edit'));
    act(() => useFirstAppStore.setState({ shows: true }));
    await waitFor(() => expect(popover()).toBeNull());
  });

  it('stop with "Don\'t show tips", and come back with the menu\'s "Show tips again", which then reads "Hide tips"', async () => {
    await renderPage({ ...VIEW, menu: true });
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
    expect(menuItem('Hide tips')).not.toBeNull();
    await click(button("Don't show tips"));
    expect(popover()).toBeNull();
    await waitFor(() => expect(storedStyles()?.tipsOff).toBe(true));
    // the menu says so at once
    await waitFor(() => expect(menuItem('Show tips again')).not.toBeNull());
    expect(menuItem('Hide tips')).toBeNull();

    // no set shows, an unseen one included
    await reload({
      ...VIEW,
      anchors: [...VIEW.anchors, 'monaco-editor'],
      triggers: ['dagboard-view', 'brick-editor'],
      menu: true,
    });
    await settle();
    expect(popover()).toBeNull();

    await click(menuItem('Show tips again') ?? undefined);
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
    await waitFor(() =>
      expect(storedStyles()?.seenTips).toEqual(['dagboard-view'])
    );
    expect(storedStyles()).not.toHaveProperty('tipsOff');
    // without a reload
    expect(menuItem('Hide tips')).not.toBeNull();
  });

  it('stop with the menu\'s "Hide tips", which closes the set that shows', async () => {
    await renderPage({ ...VIEW, menu: true });
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));

    await click(menuItem('Hide tips') ?? undefined);
    await waitFor(() => expect(popover()).toBeNull());
    expect(storedStyles()?.tipsOff).toBe(true);
    // the set shown stays seen
    expect(storedStyles()?.seenTips).toEqual(['dagboard-view']);
    expect(menuItem('Show tips again')).not.toBeNull();
  });

  it('are off in the menu once every set has been seen, and "Show tips again" shows them from the start', async () => {
    stored = seen([
      ...TIP_SETS.filter((set) => set !== 'brick-editor'),
      'first-app',
    ]);
    await renderPage({ ...VIEW, menu: true });
    // a set is still to show
    await waitFor(() => expect(menuItem('Hide tips')).not.toBeNull());

    stored = seen([...TIP_SETS]);
    await reload({ ...VIEW, menu: true });
    await waitFor(() => expect(menuItem('Show tips again')).not.toBeNull());
    await settle();
    expect(popover()).toBeNull();

    await click(menuItem('Show tips again') ?? undefined);
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
    expect(menuItem('Hide tips')).not.toBeNull();
  });

  it("skip a tip whose anchor isn't on screen, and a set with none waits for one", async () => {
    await renderPage({
      ...VIEW,
      anchors: ['dagboard-refresh', 'Open settings'],
      hidden: ['Open settings'],
    });
    await waitFor(() => expect(shownTip()?.title).toBe('Refresh'));
    // the menu's tips have no anchor on screen
    expect(button('Next')).toBeUndefined();
    await click(button('Got it'));

    await reload({ anchors: [], triggers: ['dagboard-edit'] });
    await settle();
    expect(popover()).toBeNull();
    // not seen, since it didn't show
    expect(storedStyles()?.seenTips).toEqual(['dagboard-view']);
  });

  it("point at the dagboard toolbar's Edit, Graph and Share where it shows, and else at the main menu", async () => {
    const toolbar = [
      'dagboard-toolbar-edit',
      'dagboard-toolbar-graph',
      'dagboard-toolbar-share',
    ];
    // The set's titles and texts, from the first tip to the last
    const walk = async () => {
      await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
      const tips: [string, string][] = [];
      for (;;) {
        tips.push([shownTip()!.title!, shownText()!]);
        if (!button('Next')) return tips;
        await click(button('Next'));
      }
    };

    // the app's, with the toolbar beside the main menu
    await renderPage({ ...VIEW, anchors: [...VIEW.anchors, ...toolbar] });
    const withToolbar = await walk();
    expect(withToolbar.map(([title]) => title)).toEqual([
      'Inputs change the results',
      'Refresh',
      'Edit',
      'Graph',
      'Share and PDF',
    ]);
    expect(withToolbar[2]![1]).toMatch(/^Edit turns on edit mode/);
    expect(withToolbar[4]![1]).toMatch(/^Share's PDF tab prints the dagboard/);
    // none of the menu's
    expect(withToolbar.map(([, text]) => text).join(' ')).not.toMatch(
      /this menu|same menu/
    );

    // studio's, or a page whose toolbar isn't on screen: the main menu's
    stored = {};
    await reload({
      ...VIEW,
      anchors: [...VIEW.anchors, ...toolbar],
      hidden: toolbar,
    });
    const withMenu = await walk();
    expect(withMenu.map(([title]) => title)).toEqual([
      'Inputs change the results',
      'Refresh',
      'Edit',
      'Report and PDF',
    ]);
    expect(withMenu[2]![1]).toMatch(/in this menu/);
  });

  it('end the view set with "Explain this dagboard" only while the assistant can answer', async () => {
    const explain = vi.fn();
    const page: Page = {
      anchors: ['dagboard-refresh', 'ai-assistant'],
      triggers: ['dagboard-view'],
    };
    useTipsStore.setState({ explainDagboard: explain });
    await renderPage(page, NO_KEY);
    await waitFor(() => expect(shownTip()?.title).toBe('Refresh'));
    expect(button('Next')).toBeUndefined();

    stored = {};
    await reload(page, READY);
    await waitFor(() => expect(shownTip()?.title).toBe('Refresh'));
    await click(button('Next'));
    expect(shownTip()?.title).toBe('Explain this dagboard');
    expect(explain).not.toHaveBeenCalled();
    await click(button('Explain this dagboard'));
    expect(explain).toHaveBeenCalledTimes(1);
    expect(popover()).toBeNull();

    // Nor in an edition with no assistant of its own
    stored = {};
    await reload(page, NO_ASSISTANT);
    await waitFor(() => expect(shownTip()?.title).toBe('Refresh'));
    expect(button('Next')).toBeUndefined();
  });

  it("don't take the focus, close with Esc, and keep Tab inside", async () => {
    await renderPage(VIEW);
    const input = container.querySelector('input')!;
    act(() => input.focus());
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-view'));
    expect(document.activeElement).toBe(input);
    // Not over the page, so the page's Escape still leaves its expanded graph and full view
    expect(popover()!.getAttribute('role')).toBe('dialog');
    expect(document.querySelector(OVER_THE_PAGE)).toBeNull();
    // Esc while the user types elsewhere is theirs
    await press('Escape');
    expect(popover()).not.toBeNull();

    // Tab moves between the popover's buttons, round and round
    act(() => button('Got it')!.focus());
    await press('Tab');
    expect(document.activeElement).toBe(button('Next'));
    await press('Tab');
    expect(document.activeElement).toBe(button("Don't show tips"));
    await press('Tab', true);
    expect(document.activeElement).toBe(button('Next'));
    // Next keeps the focus in the popover, on Got it once Next is gone
    await click(button('Next'));
    await click(button('Next'));
    expect(shownTip()?.title).toBe('Edit');
    await click(document.activeElement as HTMLElement);
    expect(shownTip()?.title).toBe('Report and PDF');
    expect(document.activeElement).toBe(button('Got it'));
    await press('Escape');
    expect(popover()).toBeNull();

    // Esc with nothing focused closes it too
    await reload({
      ...VIEW,
      triggers: ['dagboard-view', 'dagboard-edit'],
      anchors: [...VIEW.anchors, 'dagboard-add-floating'],
    });
    await waitFor(() => expect(shownTip()?.set).toBe('dagboard-edit'));
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    await press('Escape');
    expect(popover()).toBeNull();
  });
});

describe('the main menu\'s "Explain this dagboard"', () => {
  it("has the assistant's robot, and asks while the assistant can answer, and else says what a key adds and opens the key form", async () => {
    const explain = vi.fn();
    const page: Page = { anchors: [], triggers: [], menu: true };
    useTipsStore.setState({ explainDagboard: explain });
    await renderPage(page, NO_KEY);
    const item = () =>
      container.querySelector<HTMLElement>(
        '[data-tour="main-menu-Explain this dagboard"]'
      );
    expect(item()?.textContent).toBe(
      'Explain this dagboardWith an AI key, the assistant explains what it does and how to use its inputs.'
    );
    expect(
      item()!.querySelector('[data-icon]')?.getAttribute('data-icon')
    ).toBe('assistant');
    await click(item() ?? undefined);
    expect(explain).not.toHaveBeenCalled();
    expect(drawerShown(useRightDrawer.getState(), isWide())).toBe(true);

    await reload(page, READY);
    await waitFor(() =>
      expect(item()?.textContent).toBe('Explain this dagboard')
    );
    await click(item() ?? undefined);
    expect(explain).toHaveBeenCalledTimes(1);
  });

  it("isn't there in an edition with no assistant of its own", async () => {
    useTipsStore.setState({ explainDagboard: vi.fn() });
    await renderPage({ anchors: [], triggers: [], menu: true }, NO_ASSISTANT);
    expect(menuItem('Hide tips')).not.toBeNull();
    expect(
      container.querySelector('[data-tour="main-menu-Explain this dagboard"]')
    ).toBeNull();
  });

  it("isn't there while no dagboard is open", async () => {
    await renderPage({ anchors: [], triggers: [], menu: true });
    expect(
      container.querySelector('[data-tour="main-menu-Explain this dagboard"]')
    ).toBeNull();
  });
});

describe("a set's tips", () => {
  it("are the shared ones for the edition, then the edition's, then Explain", () => {
    const share = { anchor: 'share', title: 'Share', text: 'Shares it.' };
    const studioOnly = {
      anchor: 'x',
      title: 'Studio only',
      text: 'Only in studio.',
      editions: ['studio' as const],
    };
    const titles = (tips: { title: string }[]) =>
      tips.map(({ title }) => title);
    const shared = titles(TIPS['dagboard-view']);
    expect(
      titles(
        tipsOf(
          'dagboard-view',
          {
            edition: 'single-user',
            added: { 'dagboard-view': [share, studioOnly] },
          },
          true
        )
      )
    ).toEqual([...shared, 'Share', 'Explain this dagboard']);
    expect(
      titles(
        tipsOf(
          'dagboard-view',
          { edition: 'studio', added: { 'dagboard-view': [studioOnly] } },
          false
        )
      )
    ).toEqual([...shared, 'Studio only']);
    // Explain ends the view set only
    expect(
      titles(tipsOf('brick-editor', { edition: 'studio' }, true))
    ).toEqual(['handle()', 'Type hints and docstring', 'Run', 'Save']);
  });

  it("say a brick is Python or R in the single-user edition, whose R bricks have roxygen tags, and Python in studio", () => {
    const texts = (edition: 'single-user' | 'studio') =>
      tipsOf('brick-editor', { edition }, false).map(({ text }) => text);
    const singleUser = texts('single-user');
    expect(
      tipsOf('brick-editor', { edition: 'single-user' }, false).map(
        ({ title }) => title
      )
    ).toEqual(['handle()', 'Types and help', 'Run', 'Save']);
    expect(singleUser[0]).not.toContain('Python');
    expect(singleUser[1]).toContain("R's @param and @return tags");
    expect(singleUser[1]).toContain('roxygen');
    const studio = texts('studio');
    expect(studio.join(' ')).not.toMatch(/\bR\b|roxygen/);
    expect(studio[1]).toContain('type hints');
  });
});

describe('the drawers a tip keeps off', () => {
  const drawer = (side: string, rect: { left: number; width: number }) => {
    const element = document.createElement('aside');
    element.dataset.drawer = side;
    element.getBoundingClientRect = () =>
      ({ top: 0, height: 800, ...rect }) as DOMRect;
    document.body.appendChild(element);
    return element;
  };

  it("are the ones out on screen, but the one the tip's anchor is in", () => {
    const menu = drawer('left', { left: 0, width: 272 });
    const assistant = drawer('right', { left: 960, width: 320 });
    try {
      // The dagboard's + at the page's end: both drawers
      expect(
        drawerBoxes({ left: 900, top: 700, width: 40, height: 40 })
      ).toEqual([
        expect.objectContaining({ left: 0, width: 272 }),
        expect.objectContaining({ left: 960, width: 320 }),
      ]);
      // An anchor in the menu: the assistant's only
      expect(
        drawerBoxes({ left: 20, top: 100, width: 40, height: 40 })
      ).toEqual([expect.objectContaining({ left: 960 })]);
      // The assistant's drawer away
      assistant.inert = true;
      expect(
        drawerBoxes({ left: 900, top: 700, width: 40, height: 40 })
      ).toEqual([expect.objectContaining({ left: 0 })]);
    } finally {
      menu.remove();
      assistant.remove();
    }
  });
});

describe("the first-app tutorial's Fill in", () => {
  it('puts the value in the field that the control is or holds, as typing it would, for its own handlers', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    function Field() {
      const [value, setValue] = useState('');
      return (
        <div data-tour="function-widget-form">
          <input type="hidden" />
          <input value={value} onChange={(e) => setValue(e.currentTarget.value)} />
          <output>{value}</output>
        </div>
      );
    }
    await act(async () => root.render(<Field />));
    const control = host.querySelector<HTMLElement>('[data-tour]');
    await act(async () => {
      expect(fillField(control, 'pseudorandom_hloc')).toBe(true);
    });
    expect(host.querySelector('output')!.textContent).toBe('pseudorandom_hloc');
    // The field itself, as the input's label is
    await act(async () => {
      expect(fillField(host.querySelector('input:not([type])'), 'Ticker')).toBe(true);
    });
    expect(host.querySelector('output')!.textContent).toBe('Ticker');
    expect(fillField(document.createElement('div'), 'x')).toBe(false);
    expect(fillField(null, 'x')).toBe(false);
    act(() => root.unmount());
    host.remove();
  });
});
