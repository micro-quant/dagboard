// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { modals } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../backend/BackendProvider.tsx';
import { fakeBackend } from '../../../backend/fake-backend.ts';
import useOverlayStore from '../../../hooks/useOverlayStore.ts';
import type { Scope } from '../../../tenant/scope.ts';
import { TenantProvider } from '../../../tenant/TenantProvider.tsx';
import { DEFAULT_USER_SETTINGS } from '../../../user-settings/hooks/useUserSettings.ts';
import { ShellSlotsProvider, type ShellSlots } from '../ShellSlots.tsx';
import MenuDrawer from './MenuDrawer.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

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

// The menus' parts that read the user's settings get them from the fake
const BACKEND = fakeBackend({
  settingsRepository: { getUserSettings: async () => DEFAULT_USER_SETTINGS },
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // The menu's scroll area watches its size
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/**
 * Renders the main menu, as the open left drawer has it, with the slots an edition supplies,
 * on the page at `path`.
 */
async function renderMenu(slots: ShellSlots, path = '/') {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <MenuDrawer />,
    }),
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={NO_ORGS}>
              <BackendProvider backend={BACKEND}>
                <ShellSlotsProvider slots={slots}>
                  <RouterProvider router={router} />
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
    await router.load();
  });
}

const menuLabels = () =>
  [...container.querySelectorAll('[data-menu-label]')].map(
    (label) => label.textContent
  );

const menuItems = () =>
  [...container.querySelectorAll('[data-tour^="main-menu-"]')].map(
    (item) => item.textContent
  );

describe('the shell with no slots, under a scope with no orgs', () => {
  it('shows only the shared groups, with no user card or logout, and sends no requests', async () => {
    // The fake backend answers the settings, so anything else, such as permissions or user details, is a request
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('No requests in this test'));

    await renderMenu({});

    expect(menuLabels()).toEqual([
      'Dagboards',
      'Logic Bricks',
      'Help & Settings',
    ]);
    expect(menuItems()).toEqual([
      'New Dagboard',
      'New Logic Brick',
      'Hide tips',
      'Keyboard shortcuts',
      'About',
      'User Settings',
    ]);
    // Its anchor keeps the item's earlier name
    expect(
      container.querySelector('[data-tour="main-menu-New Function"]')
        ?.textContent
    ).toBe('New Logic Brick');
    // No entry holds a user card, and there's no logout
    expect(container.querySelectorAll('.mantine-NavLink-root')).toHaveLength(6);
    expect(container.textContent).not.toContain('Logout');
    // The tips' anchor for the menu
    expect(
      container.querySelector('[data-tour="Open settings"]')?.textContent
    ).toBe('Dagboards');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('opens the Settings dialog, and has no theme of its own', async () => {
    await renderMenu({});

    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[data-tour="main-menu-User Settings"]'
        )!
        .click()
    );
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
    });

    act(() => useOverlayStore.setState({ activeOverlay: null }));
    // The theme is only in Settings' Appearance
    expect(
      container.querySelector('.mantine-SegmentedControl-root')
    ).toBeNull();
  });
});

describe('the keyboard shortcuts', () => {
  it("are in Help, studio's Learn more, the only place that shows them: a dialog of every key, its own ones and the pages'", async () => {
    const opened = vi.spyOn(modals, 'open').mockReturnValue('shortcuts');
    await renderMenu({});

    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[data-tour="main-menu-Keyboard shortcuts"]'
        )!
        .click()
    );
    expect(opened).toHaveBeenCalledOnce();
    const { title, children } = opened.mock.calls[0]![0];
    expect(title).toBe('Keyboard shortcuts');

    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>{children}</MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const groups = [...container.querySelectorAll('section')].map((group) => [
      group.querySelector('h2')?.textContent,
      [...group.querySelectorAll('tbody tr')].map((row) => [
        row.querySelector('[data-shortcut-keys]')?.textContent,
        row.querySelector('[data-shortcut-action]')?.textContent,
      ]),
    ]);
    // Studio's own, then the pages', by where they work, with the keys of jsdom's browser, which
    // isn't a Mac's
    expect(groups.slice(0, 4)).toEqual([
      ['Everywhere', [['Ctrl + K', 'Open Spotlight']]],
      ['Dagboards', [['Ctrl + S', 'Save'], ['Ctrl + Z', 'Revert'], ['Tab', 'Next tab']]],
      ['Brick editor', [['Ctrl + S', 'Save'], ['Ctrl + R', 'Run']]],
      ['Assistant', [['Ctrl + I', 'Open the assistant']]],
    ]);
    // Last, the code editor's own keys
    expect(groups.at(-1)![0]).toBe('Code editor');
  });
});

describe("a dagboard's page", () => {
  it("has View Dagboard and Edit Dagboard, and no View Report or Edit Report, since the report is Share's", async () => {
    await renderMenu({}, '/dashboards/mine/prices');

    expect(menuItems()).toEqual([
      'New Dagboard',
      'View Dagboard',
      'Edit Dagboard',
      'New Logic Brick',
      'Hide tips',
      'Keyboard shortcuts',
      'About',
      'User Settings',
    ]);
    expect(container.textContent).not.toContain('Report');
  });
});

describe("the shell with an edition's slots", () => {
  it('shows the user card and logout', async () => {
    const logout = vi.fn();

    await renderMenu({
      account: { UserCard: () => <span>a user</span>, logout },
    });

    expect(menuLabels()).toEqual([
      'Dagboards',
      'Logic Bricks',
      'Help & Settings',
    ]);
    expect(menuItems()).toEqual([
      'New Dagboard',
      'New Logic Brick',
      'Hide tips',
      'Keyboard shortcuts',
      'About',
      'User Settings',
      'Logout',
    ]);
    expect(container.textContent).toContain('a user');

    act(() =>
      (
        container.querySelector(
          '[data-tour="main-menu-Logout"]'
        ) as HTMLButtonElement
      ).click()
    );
    expect(logout).toHaveBeenCalledOnce();
  });
});
