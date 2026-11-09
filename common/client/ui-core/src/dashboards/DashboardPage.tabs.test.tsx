// @vitest-environment jsdom
// A dagboard's tab row in edit mode: the arrow keys move between its tabs and never add
// one, the + that adds a tab is a button named for it, and the tab list holds only tabs. The
// Tab key goes to the next tab with the focus on the page, but not in a report, which shows them all,
// and only the dagboard's own tab list, not that of a subdagboard beside it.
// Each tab panel is named by its tab, and a dagboard of one tab, with no tab list in view mode, has
// no tab panel.
// A tab is no wider than its row: a long name wraps in it, and its ⋯ stays beside it.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  container,
  isDirty,
  openPage,
  renderPage,
  SHARING,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';

describe("a dagboard's tab row in edit mode", () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
  });

  // The dagboard's tab list, the one with its first tab
  const tabList = () =>
    [...document.querySelectorAll<HTMLElement>("[role='tablist']")].find(
      (list) => list.textContent?.includes('Upper case')
    )!;
  const tabs = () =>
    [...tabList().querySelectorAll<HTMLElement>("[role='tab']")].map(
      (tab) => tab.textContent
    );
  const selected = () =>
    tabList().querySelector("[role='tab'][aria-selected='true']")
      ?.textContent;
  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      );
    });
  const addTab = () =>
    document.querySelector<HTMLElement>("[aria-label='Add a tab']");
  const openEditing = async () => {
    await openPage();
    await click(button('Edit'));
    await waitForPage(() => expect(addTab()).not.toBeNull());
  };

  it('moves between the tabs with the arrow keys, Home and End, and never adds one', async () => {
    await openEditing();
    expect(tabs()).toEqual(['Upper case', 'Echo']);
    act(() => tabList().querySelector<HTMLElement>("[role='tab']")!.focus());

    press('ArrowRight');
    expect(selected()).toBe('Echo');
    // Past the last tab, which once reached the + and added a tab each time
    press('ArrowRight');
    expect(selected()).toBe('Upper case');
    // Home and End move the focus to the first and the last tab, which once was the +
    press('End');
    expect(document.activeElement?.textContent).toBe('Echo');
    press('Home');
    expect(document.activeElement?.textContent).toBe('Upper case');
    press('End');
    // and from the last tab, the arrow keys go round
    press('ArrowRight');
    expect(selected()).toBe('Upper case');
    press('ArrowLeft');
    expect(selected()).toBe('Echo');

    expect(tabs()).toEqual(['Upper case', 'Echo']);
    expect(isDirty()).toBe(false);
  });

  it('adds a tab with a button named "Add a tab", beside the tab list, not in it', async () => {
    await openEditing();
    const add = addTab()!;
    expect(add.tagName).toBe('BUTTON');
    expect(add.getAttribute('role')).toBeNull();
    expect(tabList().contains(add)).toBe(false);

    await click(add);
    await waitForPage(() => expect(tabs()).toHaveLength(3));
    expect(selected()).toBe(tabs()[2]);
    expect(isDirty()).toBe(true);
  });

  it("holds only tabs in the tab list, with each tab's ⋯ beside it", async () => {
    await openEditing();
    const list = tabList();
    // Nothing in the tab list but its tabs is focusable or has a role
    const others = [
      ...list.querySelectorAll<HTMLElement>(
        'button, a, input, select, textarea, [tabindex], [role]'
      ),
    ].filter((element) => element.getAttribute('role') !== 'tab');
    expect(others).toEqual([]);
    for (const name of ['Upper case', 'Echo']) {
      const dots = document.querySelector<HTMLElement>(
        `[aria-label='Actions for ${name}']`
      )!;
      expect(dots.tagName).toBe('BUTTON');
      expect(list.contains(dots)).toBe(false);
    }
  });

  it("keeps each tab's room for its ⋯ in rem, as the button's size is, and centres the ⋯ on the tab", async () => {
    await openEditing();
    // In px, the room stayed put at larger text sizes while the button grew over the tab's name
    for (const tab of tabList().querySelectorAll<HTMLElement>("[role='tab']")) {
      expect(tab.style.paddingRight).toMatch(/rem/);
    }
    for (const name of ['Upper case', 'Echo']) {
      const dots = document.querySelector<HTMLElement>(
        `[aria-label='Actions for ${name}']`
      )!;
      expect(dots.style.transform).toBe('translate(-100%, -50%)');
    }
  });

  it('keeps each tab no wider than its row, its name wrapping, so a long name leaves its ⋯ on the screen', async () => {
    await openEditing();
    // Mantine's tab keeps its name on one line: a long one ran past the row, the ⋯ after it
    // went off the screen, and the dagboard scrolled sideways to the tab
    for (const tab of tabList().querySelectorAll<HTMLElement>("[role='tab']")) {
      expect(tab.style.maxWidth).toBe('100%');
      const name = tab.querySelector<HTMLElement>('p')!;
      expect(name.style.whiteSpace).toBe('normal');
      expect(name.style.overflowWrap).toBe('anywhere');
    }
  });
});

describe("the Tab key on a dagboard's page", () => {
  const selected = () =>
    document.querySelector("[role='tab'][aria-selected='true']")?.textContent;
  // Tab pressed with the focus on the page itself, and whether the page took it
  const tabOnPage = () => {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };

  it('goes to the next tab with the focus on the page', async () => {
    await openPage();
    expect(selected()).toBe('Upper case');
    expect(tabOnPage()).toBe(true);
    await waitForPage(() => expect(selected()).toBe('Echo'));
  });

  it("switches the dagboard's tabs only, not those of the subdagboard beside it", async () => {
    // node 2 picks the subdagboard `other`, which the repository answers with the same dagboard,
    // so the page shows two tab lists, each on its first tab
    const dagboard = structuredClone(
      settingsAndLayouts
    ) as unknown as DagboardJson;
    dagboard.dag!.nodes!['2']!.function!.outputs = [
      { name: '_target', spec: { dataType: { scalar: 'STRING' } } },
    ];
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { dagboard });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send(
        { computationUuid: 'c-1' },
        {
          results: {
            id: 2,
            results: {
              items: [
                {
                  name: '_target',
                  value: { scalar: { string: 'local.mine/other' } },
                },
              ],
            },
          },
        }
      );
      calls[0]!.end();
    });
    await waitForPage(() => expect(calls).toHaveLength(2));
    act(() => calls[1]!.end());
    const shown = () =>
      [...document.querySelectorAll("[role='tablist']")].map(
        (list) =>
          list.querySelector("[role='tab'][aria-selected='true']")?.textContent
      );
    await waitForPage(() =>
      expect(shown()).toEqual(['Upper case', 'Upper case'])
    );

    expect(tabOnPage()).toBe(true);
    await waitForPage(() => expect(shown()).toEqual(['Echo', 'Upper case']));
  });

  it('moves the focus as the browser does in a report, which shows every tab, and keeps the tab shown after it', async () => {
    const { router } = await openPage({
      history: createMemoryHistory({ initialEntries: ['/?layout=report'] }),
    });
    await waitForPage(() => expect(container.textContent).toContain('Echo'));
    expect(document.querySelector("[role='tab']")).toBeNull();
    expect(tabOnPage()).toBe(false);
    expect(tabOnPage()).toBe(false);

    await act(async () => {
      await router.navigate({ to: '/', search: { layout: 'xl' } as never });
    });
    await waitForPage(() => expect(selected()).toBe('Upper case'));
  });
});

describe("a dagboard's tab panels", () => {
  afterEach(() => {
    act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
  });

  // The tab panels shown, each with the text of the tab that names it
  const panels = () =>
    [...document.querySelectorAll<HTMLElement>("[role='tabpanel']")]
      .filter((panel) => panel.style.display !== 'none')
      .map(
        (panel) =>
          document.getElementById(panel.getAttribute('aria-labelledby') ?? '')
            ?.textContent
      );
  // Its first tab only, with no node that picks a subdagboard
  const oneTab = {
    ...settingsAndLayouts,
    subdagboardSelector: [],
    tabs: settingsAndLayouts.tabs.slice(0, 1),
  } as unknown as DagboardJson;
  const content = () =>
    document.querySelector("[data-tour='tab-input-widgets']");
  // The dagboard of one tab, whose name it shows only in edit mode
  const openOneTab = async () => {
    const { computeStream } = fakeComputeStream();
    await renderPage(
      { computeStream },
      { slots: { dagboardToolbar: true }, dagboard: oneTab, storage: SHARING }
    );
    await waitForPage(() => expect(content()).not.toBeNull());
  };

  it('are named by their tabs', async () => {
    await openPage();
    expect(panels()).toEqual(['Upper case']);
  });

  it("aren't there for a dagboard of one tab in view mode, which shows no tab list", async () => {
    await openOneTab();
    expect(document.querySelector("[role='tablist']")).toBeNull();
    // A tab panel there was named by no tab
    expect(document.querySelector("[role='tabpanel']")).toBeNull();
  });

  it("are there for a dagboard of one tab in edit mode, which shows its tab", async () => {
    await openOneTab();
    await click(button('Edit'));
    await waitForPage(() => expect(panels()).toEqual(['Upper case']));
    expect(content()).not.toBeNull();
  });
});
