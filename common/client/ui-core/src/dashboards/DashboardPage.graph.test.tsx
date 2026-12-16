// @vitest-environment jsdom
// The dagboard page's toolbar: its compact graph and its full view, Graph
// on or off as a dagboard opens, and the graph as dagboard.ai's canvas draws it.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  assistantShown,
  button,
  click,
  closeAssistant,
  container,
  dialogPart,
  editMode,
  graph,
  graphOff,
  graphShown,
  handle,
  openPage,
  openPdf,
  phoneScreen,
  pressed,
  renderPage,
  renewRoot,
  root,
  SHARING,
  shownView,
  showView,
  switched,
  toolbar,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAssistantPageStore } from '../core/ai-assistant/store/useAssistantPageStore.ts';
import type { FakePorts } from '../core/backend/fake-backend.ts';
import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore, {
  GRAPH_SHOWN_KEY,
} from '../core/hooks/useLayoutStore.ts';
import {
  useLeftDrawer,
  useRightDrawer,
} from '../core/layouts/main-layout/drawers/drawer-store.ts';
import type { ShellSlots } from '../core/layouts/main-layout/ShellSlots.tsx';
import { useFirstAppStore } from '../core/tips/useFirstAppStore.ts';
import { useFirstBrickStore } from './edit-mode/FirstBrickCallout.tsx';
import { KIND_LEGEND_KEY } from './graph/GraphLegend.tsx';
import { kindTint } from './graph/box-kind.ts';
import useDashboardStore from './hooks/useDashboardStore.ts';
import { emptyPanelHint } from './output-panel/OutputPanelComponent.tsx';

describe('the toolbar', () => {
  afterEach(graphOff);

  describe('its compact graph and its full view', () => {
    afterEach(() => {
      Reflect.deleteProperty(document, 'fullscreenElement');
      Reflect.deleteProperty(document, 'exitFullscreen');
      Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    });

    // settings-and-layouts with a second input on node 2, Upper case, which node 1, the text, feeds
    // too: two edges between one pair of nodes
    const twoEdges = JSON.parse(JSON.stringify(settingsAndLayouts)) as {
      dag: {
        nodes: Record<string, { function?: { inputs: unknown[] } }>;
        arcs: unknown[];
      };
    };
    twoEdges.dag.nodes['2']!.function!.inputs.push({
      name: 'suffix',
      spec: { dataType: { scalar: 'STRING' } },
    });
    twoEdges.dag.arcs.push({
      source: { nodeId: 1, slotKey: '' },
      target: { nodeId: 2, slotKey: 'suffix' },
    });
    const dagboard = twoEdges as unknown as DagboardJson;

    // The browser's Fullscreen API, which jsdom lacks: a browser that grants the page's request,
    // one that refuses it, as in a frame without the permission, or one with none, as iOS Safari
    const browser = (kind: 'grants' | 'refuses' | 'lacks' = 'grants') => {
      let element: Element | null = null;
      const changed = () =>
        document.dispatchEvent(new Event('fullscreenchange'));
      const request = vi.fn(async () => {
        if (kind === 'refuses') {
          throw new TypeError('Permissions check failed');
        }
        element = document.documentElement;
        changed();
      });
      const exit = vi.fn(async () => {
        element = null;
        changed();
      });
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        get: () => element,
      });
      Object.defineProperty(document, 'exitFullscreen', {
        configurable: true,
        value: exit,
      });
      if (kind !== 'lacks') {
        Object.defineProperty(document.documentElement, 'requestFullscreen', {
          configurable: true,
          value: request,
        });
      }
      return {
        request,
        exit,
        isFullScreen: () => element !== null,
        // The browser's own Escape, or its own controls, which end its full screen
        leave: () =>
          act(() => {
            element = null;
            changed();
          }),
      };
    };

    const fullScreen = () =>
      toolbar()!.querySelector<HTMLButtonElement>(
        "[data-tour='dagboard-toolbar-full-screen']"
      )!;
    const fullView = () => useLayoutStore.getState().dashboardFullView;
    const escape = (target: Element = document.body) =>
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
    const node = (nodeId: number) =>
      graph()?.querySelector<HTMLElement>(`[data-box-place='${nodeId}']`) ??
      null;
    // The slots of a node's handles: its inputs', as targets, or its outputs', as sources. The
    // compact box's handles have none.
    const handles = (nodeId: number, type: 'source' | 'target') =>
      [
        ...node(nodeId)!.querySelectorAll(`[data-handle-type='${type}']`),
      ].map((h) => h.getAttribute('data-handle-slot'));
    const openGraph = async () => {
      await showView('Split');
      await waitForPage(() => expect(node(2)).not.toBeNull());
    };
    // Node 2 with its slots, text and suffix, and its one output, '', a row each, in the
    // editor's box as in the read-only graph's, which only the editor's edit button adds to
    const expectSlots = ({ editor = false } = {}) => {
      expect(node(2)!.textContent).toContain('text*suffix*output');
      expect(node(2)!.textContent).not.toContain('Inputs');
      expect(
        node(2)!.querySelector("[aria-label='Edit node']") !== null
      ).toBe(editor);
      expect(handles(2, 'target')).toEqual(['text', 'suffix']);
      expect(handles(2, 'source')).toEqual(['']);
    };
    // Node 2 as one box, with one handle on each side
    const expectCompact = () => {
      expect(node(2)!.textContent).not.toContain('Inputs');
      expect(node(2)!.textContent).not.toContain('suffix');
      expect(node(2)!.textContent).not.toContain('Outputs');
      expect(handles(2, 'target')).toEqual([null]);
      expect(handles(2, 'source')).toEqual([null]);
    };

    it('opens compact: Graph shows each brick as one box, with its name and run state, and a handle on each side with slots', async () => {
      browser();
      await openPage({ dagboard });
      expect(fullScreen().getAttribute('aria-label')).toBe('Full screen');
      expect(fullView()).toBe(false);

      await openGraph();
      expectCompact();
      // a block of its kind's icon and its name, without its number or its module
      const box = node(2)!.querySelector<HTMLElement>(
        "[data-tour='graph-node']"
      )!;
      expect(box.textContent).toBe('upper');
      expect(box.querySelector('svg[data-icon]')).not.toBeNull();
      await waitForPage(() => expect(box.dataset.runState).toBe('done'));
      expect(box.getAttribute('aria-label')).toBe('upper, Logic Brick, Done');
      // an input is a block too, of its own colour
      const text = node(1)!.querySelector<HTMLElement>(
        "[data-tour='graph-node']"
      )!;
      expect(text.textContent).toBe('Text');
      expect(text.style.borderRadius).toBe(box.style.borderRadius);
      // node 1, the text, has no inputs, so no handle on its left
      expect(handles(1, 'target')).toEqual([]);
      expect(handles(1, 'source')).toEqual([null]);
      // and nothing connects
      expect(
        node(2)!
          .querySelector('[data-handle-type]')!
          .hasAttribute('data-connectable')
      ).toBe(false);
    });

    // The background a box is drawn with, over the page's
    const tintOf = (element: HTMLElement) =>
      /linear-gradient\(((?:var|color-mix)\((?:[^()]|\([^()]*\))*\))/.exec(
        element.getAttribute('style') ?? ''
      )?.[1];
    const boxOf = (nodeId: number) =>
      node(nodeId)!.querySelector<HTMLElement>("[data-tour='graph-node']")!;
    // The pointer over an element, which a tooltip watches for as mouseenter
    const hover = (element: Element) =>
      act(() => {
        element.dispatchEvent(new MouseEvent('mouseenter'));
      });
    const tooltip = () =>
      document.querySelector<HTMLElement>("[role='tooltip']");

    it("colours each box by its kind with its brick icon's colour, compact and in the full view, where its state is its border alone, and has its kind's icon in both", async () => {
      browser();
      await openPage({ dagboard });
      await openGraph();
      await waitForPage(() => expect(boxOf(2).dataset.runState).toBe('done'));
      // node 1 is the text, node 2 the brick and node 3 a chart of it
      expect([1, 2, 3].map((id) => boxOf(id).dataset.kind)).toEqual([
        'inputWidget',
        'function',
        'vizWidget',
      ]);
      expect([1, 2, 3].map((id) => tintOf(boxOf(id)))).toEqual([
        kindTint('inputWidget'),
        kindTint('function'),
        kindTint('vizWidget'),
      ]);
      expect(boxOf(1).style.border).toContain('var(--mantine-primary-color-3)');
      expect(boxOf(2).querySelector('svg[data-icon]')).not.toBeNull();

      await click(fullScreen());
      await waitForPage(() => expectSlots());
      expect([1, 2, 3].map((id) => tintOf(boxOf(id)))).toEqual([
        kindTint('inputWidget'),
        kindTint('function'),
        kindTint('vizWidget'),
      ]);
      expect(boxOf(2).style.border).toContain('var(--mantine-primary-color-3)');
      expect(boxOf(2).querySelector('svg[data-icon]')).not.toBeNull();
      // with what a click on it shows, which its code mark at its end says too
      expect(boxOf(2).title).toBe('upper · examples · Done\nClick to see its code');
      expect(boxOf(2).querySelector('[data-testid="box-code-mark"]')).not.toBeNull();
      expect(boxOf(1).querySelector('[data-testid="box-code-mark"]')).toBeNull();
      expect(boxOf(3).querySelector('[data-testid="box-code-mark"]')).toBeNull();
    });

    it("colours a Link Brick's compact box violet, apart from a Logic Brick's green, which the legend lists only with one in the graph", async () => {
      browser();
      // node 7, a Link Brick, as node 2, which the catalogue says is a Logic Brick, with node 1, the
      // text, feeding both its inputs
      const withLink = structuredClone(dagboard);
      const link = structuredClone(withLink.dag!.nodes!['2']!);
      link.function!.functionId = 'test.shared/examples/fx_rates';
      withLink.dag!.nodes!['7'] = link;
      for (const slotKey of ['text', 'suffix']) {
        withLink.dag!.arcs!.push({
          source: { nodeId: 1, slotKey: '' },
          target: { nodeId: 7, slotKey },
        });
      }
      const catalog = {
        list: async () => ({
          items: {
            'test.shared/examples/upper': { doc: 'Upper case' },
            'test.shared/examples/fx_rates': { doc: 'FX rates', kind: 'link' },
          },
        }),
      } as FakePorts['functionCatalog'];
      await openPage({ dagboard: withLink, functionCatalog: catalog });
      await openGraph();
      await waitForPage(() =>
        expect(tintOf(boxOf(7))).toBe(kindTint('link'))
      );
      expect(tintOf(boxOf(2))).toBe(kindTint('function'));
      expect(boxOf(7).getAttribute('aria-label')).toMatch(
        /^fx_rates, Link Brick\b/
      );
      expect(boxOf(2).getAttribute('aria-label')).toMatch(
        /^upper, Logic Brick\b/
      );
      const items = [
        ...graph()!.querySelectorAll("[data-tour='dagboard-graph-kinds'] li"),
      ];
      expect(items.map((item) => item.textContent)).toEqual([
        'input',
        'Link Brick',
        'Logic Brick',
        'chart',
      ]);
      expect(tintOf(items[1]!.querySelector<HTMLElement>('div')!)).toBe(
        tintOf(boxOf(7))
      );
    });

    it("shows a compact box's name and its module in its tooltip, in place of its title, with its error, whose red border stays", async () => {
      browser();
      // No brick's catalog entry differs from its node, as an earlier test can leave it
      act(() => useDashboardStore.getState().setFunctionErrors({}));
      try {
        await openPage({ dagboard });
        await openGraph();
        const box = boxOf(2);
        expect(box.title).toBe('');
        expect(tooltip()).toBeNull();
        const lines = () =>
          [...tooltip()!.querySelectorAll('p')].map((line) => line.textContent);

        await hover(box);
        await waitForPage(() => expect(tooltip()).not.toBeNull());
        expect(lines()).toEqual(['upper', 'examples', 'Click to see its code']);

        act(() =>
          useDashboardStore.getState().setFunctionErrors({ 2: 'MISSING' })
        );
        await waitForPage(() =>
          expect(lines()).toEqual([
            'upper',
            'examples',
            'Error',
            'Click to see its code',
          ])
        );
        expect(boxOf(2).style.border).toContain('var(--mantine-color-red-6)');
      } finally {
        act(() => useDashboardStore.getState().setFunctionErrors({}));
      }
    });

    it("has a legend of the boxes' colours in the corner, compact and in the full view, until the viewer hides it, which the graph's control undoes", async () => {
      browser();
      await openPage({ dagboard });
      await openGraph();
      const legend = () =>
        graph()!.querySelector<HTMLElement>(
          "[data-tour='dagboard-graph-kinds']"
        );
      const toggle = () =>
        graph()!.querySelector<HTMLButtonElement>(
          "[data-tour='dagboard-graph-kinds-toggle']"
        );
      expect(
        legend()!.closest('[data-position]')!.getAttribute('data-position')
      ).toBe('top-right');
      const items = [...legend()!.querySelectorAll('li')];
      expect(items.map((item) => item.textContent)).toEqual([
        'input',
        'Logic Brick',
        'chart',
      ]);
      // each swatch as its kind's boxes are
      expect(
        items.map((item) => tintOf(item.querySelector<HTMLElement>('div')!))
      ).toEqual([1, 2, 3].map((id) => tintOf(boxOf(id))));
      expect(toggle()!.getAttribute('aria-pressed')).toBe('true');

      await click(
        legend()!.querySelector("[aria-label='Hide the box colors']")!
      );
      expect(legend()).toBeNull();
      expect(toggle()!.getAttribute('aria-pressed')).toBe('false');
      expect(toggle()!.title).toBe('Show the box colors');
      expect(localStorage.getItem(KIND_LEGEND_KEY)).toBe('false');

      // hidden still once the page opens again
      act(() => root.unmount());
      renewRoot();
      await openPage({ dagboard });
      await openGraph();
      expect(legend()).toBeNull();
      await click(toggle()!);
      expect(legend()).not.toBeNull();
      expect(localStorage.getItem(KIND_LEGEND_KEY)).toBe('true');

      // the full view's boxes have the same colours, so it has both too
      await click(fullScreen());
      await waitForPage(() => expectSlots());
      expect(legend()).not.toBeNull();
      expect(toggle()!.getAttribute('aria-pressed')).toBe('true');
    });

    // Where each box of the graph is, from its node's place and its own size
    const boxes = () =>
      [...graph()!.querySelectorAll<HTMLElement>('[data-box-place]')].map(
        (wrapper) => {
          const box = wrapper.querySelector<HTMLElement>(
            "[data-tour='graph-node']"
          )!;
          return {
            id: wrapper.dataset.boxPlace,
            left: parseFloat(wrapper.style.left),
            top: parseFloat(wrapper.style.top),
            width: parseFloat(box.style.width),
            height: parseFloat(box.style.height),
          };
        }
      );
    const overlapping = (all: ReturnType<typeof boxes>) =>
      all.flatMap((a, i) =>
        all
          .slice(i + 1)
          .filter(
            (b) =>
              a.left < b.left + b.width &&
              b.left < a.left + a.width &&
              a.top < b.top + b.height &&
              b.top < a.top + a.height
          )
          .map((b) => `${a.id} and ${b.id}`)
      );

    it('lays the full view out by each box with its slots, so no node overlaps another, with its minimap only once expanded', async () => {
      browser();
      await openPage({ dagboard });
      await openGraph();
      const minimap = () =>
        graph()!.querySelector("[data-tour='graph-view-minimap']");
      expect(boxes()).toHaveLength(6);
      expect(overlapping(boxes())).toEqual([]);
      expect(minimap()).toBeNull();

      await click(fullScreen());
      await waitForPage(() => expectSlots());
      const full = boxes();
      expect(overlapping(full)).toEqual([]);
      // node 2, with two inputs, is taller than node 1, the text, with one output
      const height = (id: string) => full.find((box) => box.id === id)!.height;
      expect(height('2')).toBeGreaterThan(height('1'));
      // the inputs on the left, then the brick, then what it feeds
      const left = (id: string) => full.find((box) => box.id === id)!.left;
      expect(left('1')).toBeLessThan(left('2'));
      expect(left('2')).toBeLessThan(left('3'));
      expect(minimap()).toBeNull();

      // Offered once expanded, and shown once the zoom bar turns it on
      await showView('Graph');
      expect(minimap()).toBeNull();
      await click(
        graph()!.querySelector("button[aria-label='Show the minimap']")!
      );
      expect(minimap()).not.toBeNull();
      await showView('Split');
      expect(minimap()).toBeNull();
    });

    it("offers the editor's minimap, as studio's has it, hidden until the zoom bar shows it", async () => {
      await openPage({ slots: {}, dagboard });
      act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
      await waitForPage(() => expect(node(2)).not.toBeNull());
      const minimap = () =>
        graph()!.querySelector("[data-tour='graph-view-minimap']");
      expect(minimap()).toBeNull();
      await click(
        graph()!.querySelector("button[aria-label='Show the minimap']")!
      );
      expect(minimap()).not.toBeNull();
      expect(
        graph()!.querySelector("[data-tour='dagboard-graph-minimap']")
      ).toBeNull();
    });

    it("puts the page in the browser's full screen, with the layout or the graph's slots, and Exit full screen returns to compact", async () => {
      const fake = browser();
      await openPage({ dagboard });

      // With Graph off, the dagboard's layout
      await click(fullScreen());
      expect(fake.request).toHaveBeenCalledTimes(1);
      expect(fake.isFullScreen()).toBe(true);
      expect(fullView()).toBe(true);
      expect(fullScreen().getAttribute('aria-label')).toBe('Exit full screen');
      expect(graphShown()).toBe(false);
      expect(container.textContent).toContain('Upper case');

      // With Graph on, the slots
      await openGraph();
      expectSlots();

      await click(fullScreen());
      expect(fake.exit).toHaveBeenCalledTimes(1);
      expect(fake.isFullScreen()).toBe(false);
      expect(fullView()).toBe(false);
      expect(fullScreen().getAttribute('aria-label')).toBe('Full screen');
      await waitForPage(() => expectCompact());

      await click(fullScreen());
      await waitForPage(() => expectSlots());
    });

    it('closes the side panel as it starts, so only the dagboard and its toolbar show, and lets it open again in it', async () => {
      browser();
      await openPage({ dagboard });
      act(() => useRightDrawer.getState().setState('open'));

      await click(fullScreen());
      expect(fullView()).toBe(true);
      expect(assistantShown()).toBe(false);
      // The menu too
      expect(useLeftDrawer.getState().hidden).toBe(true);

      act(() => useRightDrawer.getState().open());
      expect(fullView()).toBe(true);
      expect(assistantShown()).toBe(true);
      act(() => closeAssistant());
    });

    it('brings the assistant back as it ends, where the user had left it open on a wide screen, and the device keeps that it was', async () => {
      browser();
      const matchMedia = window.matchMedia;
      window.matchMedia = vi.fn((query: string) => ({
        ...matchMedia(query),
        matches: query.includes('min-width'),
      }));
      try {
        await openPage({ dagboard });
        act(() => useRightDrawer.getState().open());

        await click(fullScreen());
        expect(assistantShown()).toBe(false);
        expect(localStorage.getItem('drawer-right-state')).toBe('open');

        await click(fullScreen());
        expect(fullView()).toBe(false);
        expect(assistantShown()).toBe(true);

        // Closed before, it stays closed
        act(() => useRightDrawer.getState().close());
        await click(fullScreen());
        await click(fullScreen());
        expect(assistantShown()).toBe(false);
      } finally {
        window.matchMedia = matchMedia;
        act(() => closeAssistant());
        localStorage.removeItem('drawer-right-state');
      }
    });

    it('tells the assistant the dagboard beside it while its page is open', async () => {
      await openPage({ dagboard });
      expect(useAssistantPageStore.getState().page).toEqual({
        kind: 'dagboard',
        path: 'mine/prices',
        title: 'prices',
      });
    });

    it("returns to compact when the browser's full screen ends, as with its Escape, and with the page's Escape", async () => {
      const fake = browser();
      await openPage({ dagboard });
      await openGraph();
      await click(fullScreen());
      await waitForPage(() => expectSlots());

      fake.leave();
      expect(fullView()).toBe(false);
      expect(fake.exit).not.toHaveBeenCalled();
      await waitForPage(() => expectCompact());

      await click(fullScreen());
      expect(fake.isFullScreen()).toBe(true);
      escape();
      expect(fullView()).toBe(false);
      expect(fake.exit).toHaveBeenCalledTimes(1);
      expect(fake.isFullScreen()).toBe(false);
      await waitForPage(() => expectCompact());
    });

    it.each(['refuses', 'lacks'] as const)(
      "still gives the full view, in the window, where the browser %s full screen, with the graph's slots, and Escape leaves it",
      async (kind) => {
        const fake = browser(kind);
        await openPage({ dagboard });
        await openGraph();

        await click(fullScreen());
        expect(fake.request).toHaveBeenCalledTimes(kind === 'refuses' ? 1 : 0);
        expect(fake.isFullScreen()).toBe(false);
        expect(fullView()).toBe(true);
        expect(fullScreen().getAttribute('aria-label')).toBe(
          'Exit full screen'
        );
        await waitForPage(() => expectSlots());

        escape();
        expect(fullView()).toBe(false);
        expect(fake.exit).not.toHaveBeenCalled();
        await waitForPage(() => expectCompact());
      }
    );

    it('shows the slots while editing the graph, compact or in the full view, where nodes still connect', async () => {
      browser();
      await openPage({ dagboard });
      await click(button('Edit'));
      await openGraph();
      expect(editMode()).toBe('graph');
      expectSlots({ editor: true });
      expect(handle(2, 'target').hasAttribute('data-connectable')).toBe(true);

      await click(fullScreen());
      expect(fullView()).toBe(true);
      expectSlots({ editor: true });
      await click(fullScreen());
      expect(fullView()).toBe(false);
      expectSlots({ editor: true });
    });

    it("keeps the slots without the shell's toolbar, as in studio, whose only graph is the editor's", async () => {
      await openPage({ slots: {}, dagboard });
      expect(toolbar()).toBeNull();

      act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
      await waitForPage(() => expect(node(2)).not.toBeNull());
      expectSlots({ editor: true });
    });

    it('lets Escape close a dialog first, and then leaves', async () => {
      browser('refuses');
      await openPage({ dagboard });
      await click(fullScreen());

      act(() => openConfirmModal({ title: 'A question', onConfirm: () => {} }));
      const dialog = () => document.querySelector('[role="dialog"]');
      await waitForPage(() => expect(dialog()).not.toBeNull());
      escape(dialog()!);
      expect(fullView()).toBe(true);
      await waitForPage(() => expect(dialog()).toBeNull());

      escape();
      expect(fullView()).toBe(false);
    });

    it("ends with the report, whose own controls take the toolbar's place, and with the page, and the browser's full screen with it", async () => {
      const fake = browser();
      // PDF's print dialog
      vi.spyOn(window, 'print').mockImplementation(() => {});
      await openPage({ dagboard });
      await click(fullScreen());

      await openPdf();
      await click(dialogPart('report'));
      await waitForPage(() => expect(toolbar()).toBeNull());
      expect(fullView()).toBe(false);
      expect(fake.isFullScreen()).toBe(false);

      act(() => root.unmount());
      renewRoot();
      await openPage({ dagboard });
      await click(fullScreen());
      expect(fake.isFullScreen()).toBe(true);
      act(() => root.unmount());
      renewRoot();
      expect(fullView()).toBe(false);
      expect(fake.isFullScreen()).toBe(false);
    });
  });

  describe("Graph on or off as a dagboard opens, the viewer's last choice", () => {
    afterEach(() => {
      act(() => {
        useLayoutStore.getState().setDashboardEditMode(undefined);
        useLayoutStore.setState({ dashboardSplit: true });
      });
    });

    const kept = () => localStorage.getItem(GRAPH_SHOWN_KEY);
    // The page opened again, as another dagboard opens, or after a reload
    const reopenPage = async (options?: Parameters<typeof openPage>[0]) => {
      act(() => root.unmount());
      renewRoot();
      await openPage(options);
    };
    // Each view the page has rendered, from the split's data-view as it changed
    const watchViews = () => {
      const views: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.attributeName === 'data-view' && record.oldValue) {
            views.push(record.oldValue);
          }
        }
      });
      observer.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-view'],
        attributeOldValue: true,
      });
      return () => {
        observer.disconnect();
        return [...views, shownView()];
      };
    };

    it('opens with the graph split above the dagboard on the first run, with no render of the dagboard alone first', async () => {
      localStorage.removeItem(GRAPH_SHOWN_KEY);
      await openPage();
      expect(pressed('Graph')).toBe(true);
      expect(shownView()).toBe('split');
      await waitForPage(() => expect(graphShown()).toBe(true));
      // the first run's default, which isn't a choice
      expect(kept()).toBeNull();

      // the store starts with it, and has it again once the page closes, as the next one opens
      vi.resetModules();
      const { default: freshStore } =
        await import('../core/hooks/useLayoutStore.ts');
      expect(freshStore.getState().dashboardGraphShown).toBe(true);
      act(() => useLayoutStore.getState().setDashboardGraphShown(false));
      const views = watchViews();
      await reopenPage();
      expect(views()).toEqual(['split']);
    });

    it.each([null, 'true'])("opens with no graph and no Graph on a phone, where the dagboard is only read, with Graph kept as %s", async (stored) => {
      if (stored === null) {
        localStorage.removeItem(GRAPH_SHOWN_KEY);
      } else {
        localStorage.setItem(GRAPH_SHOWN_KEY, stored);
      }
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
      await openPage();
      expect(
        document.querySelector("[data-tour='dagboard-toolbar-graph']")
      ).toBeNull();
      expect(shownView()).toBe('dagboard');
      // The choice made on a wider screen stays for it
      expect(kept()).toBe(stored);
    });

    it("opens each dagboard with the toolbar's and Edit's last Graph, after a reload too", async () => {
      const reloaded = async () => {
        vi.resetModules();
        const { default: freshStore } =
          await import('../core/hooks/useLayoutStore.ts');
        return freshStore.getState().dashboardGraphShown;
      };
      localStorage.removeItem(GRAPH_SHOWN_KEY);
      await openPage();
      expect(shownView()).toBe('split');

      await click(button('Graph'));
      expect(kept()).toBe('false');
      expect(await reloaded()).toBe(false);
      const views = watchViews();
      await reopenPage();
      expect(views()).toEqual(['dagboard']);
      expect(pressed('Graph')).toBe(false);

      await click(button('Graph'));
      expect(kept()).toBe('true');
      expect(await reloaded()).toBe(true);
      await reopenPage();
      expect(shownView()).toBe('split');

      // Edit's Graph, as it leaves and enters the graph, but not Edit itself
      await click(button('Edit'));
      expect(editMode()).toBe('graph');
      await click(button('Graph'));
      expect(editMode()).toBe('layout');
      expect(kept()).toBe('false');
      await click(button('Edit'));
      expect(kept()).toBe('false');
      await click(button('Edit'));
      await click(button('Graph'));
      expect(editMode()).toBe('graph');
      expect(kept()).toBe('true');
      await click(button('Edit'));
      expect(editMode()).toBeUndefined();
      expect(kept()).toBe('true');
      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
      await reopenPage();
      expect(pressed('Graph')).toBe(true);
    });

    it('keeps Graph off where the divider closed the split past the top', async () => {
      localStorage.removeItem(GRAPH_SHOWN_KEY);
      await openPage();
      const separator = document.querySelector<HTMLElement>(
        "[role='separator'][aria-label='Resize the graph']"
      )!;
      for (const key of ['Home', 'Home']) {
        act(() => {
          separator.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true })
          );
        });
      }
      await act(() => switched());
      expect(shownView()).toBe('dagboard');
      expect(kept()).toBe('false');
      await reopenPage();
      expect(pressed('Graph')).toBe(false);
    });

    it('opens with Graph off and keeps nothing without the toolbar, as in studio, or view-only', async () => {
      localStorage.setItem(GRAPH_SHOWN_KEY, 'true');
      await openPage({ slots: {} });
      expect(useLayoutStore.getState().dashboardGraphShown).toBe(false);
      // edit mode's Graph, in the strip, in the dagboard's place
      const stripGraph = () =>
        document.querySelector(
          "[data-tour='dagboard-edit-strip'] [data-tour='dagboard-toolbar-graph']"
        );
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      await waitForPage(() => expect(stripGraph()).not.toBeNull());
      await click(stripGraph()!);
      expect(editMode()).toBe('graph');
      await click(stripGraph()!);
      expect(editMode()).toBe('layout');
      expect(kept()).toBe('true');

      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
      await reopenPage({ viewOnly: true });
      expect(useLayoutStore.getState().dashboardGraphShown).toBe(false);
      expect(kept()).toBe('true');
    });
  });

  describe("as dagboard.ai's canvas draws it", () => {
    afterEach(() => {
      closeAssistant();
      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    });

    it("has no cards without the shell's slots, as in studio", async () => {
      await openPage({ slots: {} });
      const panel = document.querySelector("[data-tour='output-panel-0']")!;
      expect(panel.hasAttribute('data-with-border')).toBe(true);
      expect(
        document.querySelector("[data-tour^='viz-widget-'] h4")?.textContent
      ).toBe('Upper');
    });

    it('draws one card a widget, with its title on the left, in a panel that is no box of its own, and the inputs in their own card', async () => {
      await openPage({ slots: { dagboardToolbar: true, dagboardCards: true } });
      const panel = document.querySelector<HTMLElement>(
        "[data-tour='output-panel-0']"
      )!;
      expect(panel.hasAttribute('data-with-border')).toBe(false);
      expect(panel.textContent).toContain('Result');
      const widget = document.querySelector<HTMLElement>(
        "[data-tour^='viz-widget-']"
      )!;
      expect(widget.hasAttribute('data-with-border')).toBe(true);
      // still its heading, which a report's PDF and a screen reader find it by
      const title = widget.querySelector<HTMLElement>('h4')!;
      expect(title.textContent).toBe('Upper');
      expect(title.style.textAlign).toBe('left');
      const inputs = document.querySelector("[data-tour='dagboard-inputs']")!;
      expect(inputs.hasAttribute('data-with-border')).toBe(true);
      expect(inputs.textContent).toContain('Text');

      // a panel shows its box in layout mode, where its widgets move
      await click(button('Edit'));
      expect(panel.hasAttribute('data-with-border')).toBe(true);
    });

    it("says in a widget's corner which brick it waits on while that brick runs", async () => {
      const { computeStream, calls } = fakeComputeStream();
      // with no subdagboard, which would wait for Upper case to pick it, so its widgets show at once
      const dagboard = {
        ...settingsAndLayouts,
        subdagboardSelector: [],
      } as unknown as DagboardJson;
      await renderPage(
        { computeStream },
        { slots: { dagboardToolbar: true, dagboardCards: true }, dagboard }
      );
      await waitForPage(() => expect(calls).toHaveLength(1));
      const marks = () =>
        [...document.querySelectorAll("[data-tour^='running-']")].map(
          (mark) => [mark.getAttribute('data-tour'), mark.textContent]
        );
      // the text is done, so Upper case, which widgets 3 and 4 show, runs
      act(() =>
        calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 1 } })
      );
      await waitForPage(() =>
        expect(marks()).toEqual([
          ['running-3', 'upper() running'],
          ['running-4', 'upper() running'],
        ])
      );

      act(() => {
        calls[0]!.send({ results: { id: 2 } });
        calls[0]!.end();
      });
      await waitForPage(() => expect(marks()).toEqual([]));
    });

    // A new dagboard, as DIY from scratch opens it: nothing in it, and one empty tab
    const empty = {
      ...settingsAndLayouts,
      dag: { nodes: {}, arcs: [] },
      inputPanel: { inputWidgets: [], mergeInputsWithParent: true },
      tabs: [{ name: 'Tab 1', outputPanels: [{ visualizationWidgets: [] }] }],
      subdagboardSelector: [],
      defaultValues: {},
    } as unknown as DagboardJson;
    const openEmpty = async (slots: ShellSlots = { dagboardToolbar: true }) => {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage(
        { computeStream },
        { slots, dagboard: empty, storage: SHARING }
      );
      await waitForPage(() => expect(calls).toHaveLength(1));
      act(() => calls[0]!.end());
      await waitForPage(() =>
        expect(
          document.querySelector("[data-tour='output-panel-0']")
        ).not.toBeNull()
      );
    };
    const emptyState = () =>
      document.querySelector<HTMLElement>("[data-tour='dagboard-empty']");
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const tour = (id: string) =>
      document.querySelector<HTMLElement>(`[data-tour='${id}']`);
    // Every + on the page, by its name
    const pluses = () =>
      document.querySelectorAll(
        "[aria-label='Add an Input, Logic, Link or Viz Brick']"
      );
    // Picks the page's + menu's item, and waits for the picker it opens
    const add = async (
      item: 'input' | 'logic' | 'link' | 'viz',
      title: string
    ) => {
      await click(tour('dagboard-add-floating')!);
      await waitForPage(() =>
        expect(tour(`dagboard-add-${item}`)).not.toBeNull()
      );
      await click(tour(`dagboard-add-${item}`)!);
      await waitForPage(() => expect(modal()?.textContent).toContain(title));
      act(() => modals.closeAll());
      await waitForPage(() => expect(modal()).toBeNull());
    };

    it("shows an empty dagboard's grid what to do first: out of edit mode, Edit, which turns it on, and in edit mode, the page's one + at its corner, whose menu adds an Input, Logic, Link or Viz Brick, with no + of its own; and Ask the assistant, which opens its panel", async () => {
      await openEmpty();
      expect(emptyState()!.textContent).toContain(
        'This dagboard is empty. Turn on Edit to add bricks'
      );
      expect(pluses()).toHaveLength(0);
      expect(tour('dagboard-empty-assistant')).not.toBeNull();

      await click(tour('dagboard-empty-edit')!);
      expect(editMode()).toBe('layout');
      expect(emptyState()!.textContent).toContain(
        'Start with the + Add button at the bottom right, or ask the assistant'
      );
      expect(tour('dagboard-empty-edit')).toBeNull();
      // one +, the page's, and none in the empty state or at the tab's end
      expect(pluses()).toHaveLength(1);
      expect(pluses()[0]!.getAttribute('data-tour')).toBe(
        'dagboard-add-floating'
      );

      await add('input', 'Input Brick Selection');
      await add('logic', 'Select Logic Brick');
      await add('link', 'Select Link Brick');
      await add('viz', 'Viz Brick Selection');
      expect(editMode()).toBe('layout');

      await click(tour('dagboard-empty-assistant')!);
      expect(assistantShown()).toBe(true);
    });

    it("says on a phone, which has no edit mode, to open an empty dagboard on a larger screen, with no Edit, and Ask the assistant", async () => {
      phoneScreen();
      await openEmpty();
      expect(emptyState()!.textContent).toContain(
        'This dagboard is empty. Open it on a larger screen to add bricks'
      );
      expect(tour('dagboard-empty-edit')).toBeNull();
      expect(tour('dagboard-empty-assistant')).not.toBeNull();
      expect(pluses()).toHaveLength(0);
    });

    it("leaves the assistant out of the empty state in an edition with no assistant of its own, as in an AI client's frame", async () => {
      await openEmpty({ dagboardToolbar: true, assistant: false });
      expect(emptyState()!.textContent).toContain(
        'This dagboard is empty. Turn on Edit to add bricks'
      );
      expect(emptyState()!.textContent).not.toContain('assistant');
      expect(tour('dagboard-empty-assistant')).toBeNull();

      await click(tour('dagboard-empty-edit')!);
      expect(emptyState()!.textContent).toContain('Start with the + Add button at the bottom right');
      expect(emptyState()!.textContent).not.toContain('assistant');
      expect(tour('dagboard-empty-assistant')).toBeNull();
    });

    describe("the callout on an empty dagboard's one +", () => {
      const callout = () => tour('dagboard-first-brick');
      const TEXT = 'Add your first brick: an Input, Logic, Link or Viz Brick';
      const edit = (on: boolean) =>
        act(() =>
          useLayoutStore
            .getState()
            .setDashboardEditMode(on ? 'layout' : undefined)
        );
      beforeEach(() => {
        act(() => useFirstBrickStore.setState({ closed: [] }));
      });

      it('shows beside the + while Edit is on, describes it, and closes for good once its menu opens', async () => {
        await openEmpty();
        expect(callout()).toBeNull();
        edit(true);
        await waitForPage(() => expect(callout()).not.toBeNull());
        expect(callout()!.getAttribute('role')).toBe('status');
        expect(callout()!.textContent).toBe(TEXT);
        const plus = tour('dagboard-add-floating')!;
        const described = plus.getAttribute('aria-describedby');
        expect(document.getElementById(described!)!.textContent).toBe(TEXT);

        await click(plus);
        await waitForPage(() => expect(callout()).toBeNull());
        expect(plus.hasAttribute('aria-describedby')).toBe(false);
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
          );
        });
        await waitForPage(() =>
          expect(
            tour('dagboard-add-floating')!.getAttribute('aria-expanded')
          ).toBe('false')
        );
        // not back after Edit off and on
        edit(false);
        edit(true);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(callout()).toBeNull();
      });

      it('waits while the first-app tutorial shows, which it would repeat', async () => {
        act(() => useFirstAppStore.setState({ shows: true }));
        try {
          await openEmpty();
          edit(true);
          await new Promise((resolve) => setTimeout(resolve, 50));
          expect(callout()).toBeNull();
        } finally {
          act(() => useFirstAppStore.setState({ shows: false }));
        }
        await waitForPage(() => expect(callout()).not.toBeNull());
      });

      it('closes for good with its ×, which the browser keeps for a saved dagboard', async () => {
        await openEmpty();
        edit(true);
        await waitForPage(() => expect(callout()).not.toBeNull());
        await click(callout()!.querySelector("[aria-label='Dismiss']")!);
        await waitForPage(() => expect(callout()).toBeNull());
        expect(
          JSON.parse(localStorage.getItem('dagboard-first-brick-closed')!)
        ).toEqual(['prices']);
        edit(false);
        edit(true);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(callout()).toBeNull();
      });

      it('closes for good once the dagboard has a node, however it was added, as on the graph', async () => {
        await openEmpty();
        edit(true);
        await showView('Split');
        await waitForPage(() => expect(callout()).not.toBeNull());
        // still on the dagboard's +, the page's one
        expect(pluses()).toHaveLength(1);

        act(() => {
          graph()!
            .querySelector("[data-tour='graph-view-pane']")!
            .dispatchEvent(
              new MouseEvent('dblclick', {
                clientX: 300,
                clientY: 120,
                bubbles: true,
              })
            );
        });
        await waitForPage(() =>
          expect(tour('dagboard-add-menu')).not.toBeNull()
        );
        await click(tour('dagboard-add-input')!);
        await waitForPage(() =>
          expect(tour('input-widget-card-text-input')).not.toBeNull()
        );
        await click(tour('input-widget-card-text-input')!);
        await waitForPage(() =>
          expect(tour('node-editor-save-button')).not.toBeNull()
        );
        await click(tour('node-editor-save-button')!);
        await waitForPage(() => expect(emptyState()).toBeNull());
        await waitForPage(() => expect(callout()).toBeNull());
        expect(useFirstBrickStore.getState().closed).toEqual(['prices']);
      });
    });

    it("shows an empty panel in layout mode where its widgets come from, the page's one +, which adds a chart in it, as in a new dagboard in studio", async () => {
      const hint = () => tour('dagboard-panel-hint');
      const panel = () =>
        document.querySelector("[data-tour='output-panel-0']")!;
      await openEmpty({});
      expect(hint()).toBeNull();
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(emptyState()).toBeNull();
      expect(panel().contains(hint())).toBe(true);
      expect(hint()!.textContent).toBe(emptyPanelHint());
      // on the panel's own fill, the dots' in light mode, so that no dot crosses it
      expect(hint()!.style.background).toBe('var(--mantine-color-white)');
      expect(pluses()).toHaveLength(1);

      await click(tour('dagboard-add-floating')!);
      await waitForPage(() =>
        expect(
          document.querySelector("[data-tour='dagboard-add-viz']")
        ).not.toBeNull()
      );
      await click(document.querySelector("[data-tour='dagboard-add-viz']")!);
      const card = () =>
        document.querySelector("[data-tour='input-widget-card-text-output']");
      await waitForPage(() => expect(card()).not.toBeNull());
      await click(card()!);
      const save = () =>
        document.querySelector("[data-tour='node-editor-save-button']");
      await waitForPage(() => expect(save()).not.toBeNull());
      await click(save()!);
      await waitForPage(() => expect(modal()).toBeNull());
      expect(
        panel().querySelectorAll("[data-tour^='viz-widget-']")
      ).toHaveLength(1);
      expect(hint()).toBeNull();
    });

    it("has no Logic Bricks' ƒx tab in layout mode until there's a brick, where studio keeps it", async () => {
      const fxTab = () => document.querySelector("[data-tour='dagboard-bricks-tab']");
      await openEmpty();
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(emptyState()).not.toBeNull();
      expect(fxTab()).toBeNull();

      act(() => root.unmount());
      renewRoot();
      await openPage();
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(emptyState()).toBeNull();
      expect(fxTab()).not.toBeNull();

      act(() => root.unmount());
      renewRoot();
      await openEmpty({});
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(emptyState()).toBeNull();
      expect(fxTab()).not.toBeNull();
    });
  });
});
