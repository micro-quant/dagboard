// @vitest-environment jsdom
// The dagboard page's toolbar: the split of the graph and the dagboard, and a
// box's and a wire's run details.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  container,
  editMode,
  expandButton,
  graph,
  GRAPH_PANE,
  graphOff,
  openPage,
  pressed,
  renderPage,
  renewRoot,
  root,
  SHARING,
  shownView,
  showView,
  switched,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { NodeResultsJson } from '@microquant/contracts/shared/dag';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore, {
  GRAPH_EXPANDED_KEY,
  GRAPH_SHOWN_KEY,
  SPLIT_SIZE,
  SPLIT_SIZE_KEY,
} from '../core/hooks/useLayoutStore.ts';
import { DrawerResizer } from '../core/layouts/main-layout/drawers/DrawerResizer.tsx';
import type { ShellSlots } from '../core/layouts/main-layout/ShellSlots.tsx';
import {
  dagboardKey,
  useFirstAppStore,
} from '../core/tips/useFirstAppStore.ts';
import { useLinkedSelection } from './graph/linked-selection.ts';
import { useShownInGraph } from './graph/show-in-graph.ts';
import type { DagboardResults } from './providers/DagboardProvider/utils/dagboard-results.ts';
import { fakeDagboardResults } from './providers/DagboardProvider/utils/fake-dagboard-results.ts';

describe('the toolbar', () => {
  afterEach(graphOff);

  describe('the split of the graph and the dagboard', () => {
    afterEach(() => {
      act(() => {
        useLayoutStore.getState().setDashboardEditMode(undefined);
        useLayoutStore.setState({ dashboardSplit: true });
        useLayoutStore.getState().setDashboardSplitSize(SPLIT_SIZE);
      });
    });

    const split = () =>
      document.querySelector<HTMLElement>("[data-tour='dagboard-split']")!;
    const pane = (view: 'graph' | 'dagboard') =>
      document.querySelector<HTMLElement>(
        view === 'graph'
          ? "[data-tour='dagboard-graph-pane']"
          : "[data-tour='dagboard-pane']"
      )!;
    const shown = (view: 'graph' | 'dagboard') =>
      pane(view).style.visibility !== 'hidden';
    const separator = () =>
      document.querySelector<HTMLElement>(
        "[role='separator'][aria-label='Resize the graph']"
      );
    const size = () => separator()!.getAttribute('aria-valuenow');
    const press = (key: string, shiftKey = false) =>
      act(() => {
        separator()!.dispatchEvent(
          new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })
        );
      });
    const pointer = (type: string, at: number, target: Element) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent(type, { clientX: at, clientY: at, bubbles: true })
        );
      });
    const minimap = () =>
      graph()?.querySelector("[data-tour='graph-view-minimap']") ?? null;
    const escape = () =>
      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          })
        );
      });
    // A window this wide, from the media queries the page asks
    const windowOf = (width: number) => {
      window.matchMedia = vi.fn((query: string) => {
        const min = /min-width: ([\d.]+)(px|em)/.exec(query);
        const max = /max-width: ([\d.]+)(px|em)/.exec(query);
        const px = (m: RegExpExecArray) =>
          parseFloat(m[1]!) * (m[2] === 'em' ? 16 : 1);
        return {
          matches: min ? width >= px(min) : max ? width <= px(max) : false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        };
      });
    };

    it('shows the graph above and the dagboard below it as Graph, a toggle with no menu, turns on, and keeps both mounted as the view changes to the graph or the dagboard alone', async () => {
      await openPage();
      const dagboard = document.getElementById('dashboard-root')!;
      expect(graph()).toBeNull();
      expect(button('Graph').getAttribute('aria-haspopup')).toBeNull();
      expect(button('Graph').getAttribute('aria-pressed')).toBe('false');

      await click(button('Graph'));
      expect(document.querySelector("[role='menu']")).toBeNull();
      await waitForPage(() =>
        expect(graph()?.querySelector('[data-box-place]')).not.toBeNull()
      );
      const flow = graph()!;
      expect(split().dataset.view).toBe('split');
      expect(split().style.flexDirection).toBe('column');
      expect(shown('graph') && shown('dagboard')).toBe(true);
      expect(
        pane('graph').compareDocumentPosition(pane('dagboard')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(pane('dagboard').contains(dagboard)).toBe(true);
      expect(container.textContent).toContain('Upper case');
      // Each brick's run state, beside its results
      await waitForPage(() =>
        expect(
          flow.querySelectorAll("[data-tour='graph-node'][data-run-state]")
            .length
        ).toBeGreaterThan(0)
      );
      expect(separator()!.getAttribute('aria-orientation')).toBe('horizontal');
      expect(size()).toBe('50');

      // Expanded by the graph's control, a toggle: the dagboard stays, out of sight
      expect(expandButton()!.getAttribute('aria-label')).toBe(
        'Expand the graph'
      );
      expect(expandButton()!.getAttribute('aria-pressed')).toBe('false');
      await click(expandButton()!);
      expect(split().dataset.view).toBe('graph');
      expect(pressed('Graph')).toBe(true);
      expect(shown('graph')).toBe(true);
      expect(shown('dagboard')).toBe(false);
      expect(separator()).toBeNull();
      expect(graph()).toBe(flow);
      expect(document.getElementById('dashboard-root')).toBe(dagboard);
      expect(expandButton()!.getAttribute('aria-pressed')).toBe('true');

      // and back to the split, by the control, and by Escape
      await click(expandButton()!);
      expect(split().dataset.view).toBe('split');
      await click(expandButton()!);
      expect(split().dataset.view).toBe('graph');
      escape();
      expect(split().dataset.view).toBe('split');
      expect(shown('graph') && shown('dagboard')).toBe(true);
      // where Escape does nothing more
      escape();
      expect(split().dataset.view).toBe('split');

      // Graph off: the dagboard alone, and the graph stays, out of sight
      await click(expandButton()!);
      await click(button('Graph'));
      expect(pressed('Graph')).toBe(false);
      expect(split().dataset.view).toBe('dagboard');
      expect(shown('graph')).toBe(false);
      expect(shown('dagboard')).toBe(true);
      expect(graph()).toBe(flow);
      expect(document.getElementById('dashboard-root')).toBe(dagboard);

      // and Graph on opens the graph as it was closed, expanded here
      await click(button('Graph'));
      expect(split().dataset.view).toBe('graph');
      expect(graph()).toBe(flow);
      expect(document.getElementById('dashboard-root')).toBe(dagboard);
      expect(shown('graph')).toBe(true);
      expect(shown('dagboard')).toBe(false);
    });

    it('reopens the graph as it was closed, expanded or split, as the viewer last left it, after a reload too', async () => {
      const reopened = async () => {
        vi.resetModules();
        const { default: freshStore } = await import(
          '../core/hooks/useLayoutStore.ts'
        );
        return freshStore.getState().dashboardSplit ? 'split' : 'graph';
      };
      await openPage();
      expect(localStorage.getItem(GRAPH_EXPANDED_KEY)).toBeNull();
      expect(await reopened()).toBe('split');

      // closed expanded, it opens expanded
      await showView('Graph');
      expect(localStorage.getItem(GRAPH_EXPANDED_KEY)).toBe('true');
      await click(button('Graph'));
      expect(shownView()).toBe('dagboard');
      await click(button('Graph'));
      expect(shownView()).toBe('graph');
      expect(await reopened()).toBe('graph');

      // closed from the split, at its size, it opens split at that size
      escape();
      expect(shownView()).toBe('split');
      expect(localStorage.getItem(GRAPH_EXPANDED_KEY)).toBe('false');
      press('ArrowDown');
      expect(size()).toBe('52');
      await click(button('Graph'));
      await click(button('Graph'));
      expect(shownView()).toBe('split');
      expect(size()).toBe('52');
      expect(await reopened()).toBe('split');
    });

    it('reopens the split after the divider closed it past the top, and the graph expanded after the divider expanded it', async () => {
      await openPage();
      await showView('Split');
      press('Home');
      press('Home');
      await act(() => switched());
      expect(shownView()).toBe('dagboard');
      await click(button('Graph'));
      expect(shownView()).toBe('split');

      press('End');
      press('End');
      await act(() => switched());
      expect(shownView()).toBe('graph');
      await click(button('Graph'));
      await click(button('Graph'));
      expect(shownView()).toBe('graph');
    });

    // Nothing of the view that's off is drawn, not only hidden: a graph's boxes once showed through a
    // pane that was only `visibility: hidden`
    it('draws nothing of the view that’s off, which takes no focus or click and isn’t read, and gives the view back whole as it shows again', async () => {
      const hiding = (view: 'graph' | 'dagboard') => ({
        contentVisibility: pane(view).style.contentVisibility,
        pointerEvents: pane(view).style.pointerEvents,
        zIndex: pane(view).style.zIndex,
        inert: pane(view).inert,
        ariaHidden: pane(view).getAttribute('aria-hidden'),
      });
      const OFF = {
        contentVisibility: 'hidden',
        pointerEvents: 'none',
        zIndex: '-1',
        inert: true,
        ariaHidden: 'true',
      };
      const ON = {
        contentVisibility: '',
        pointerEvents: '',
        zIndex: '',
        inert: false,
        ariaHidden: null,
      };
      await openPage();
      await showView('Split');
      await waitForPage(() =>
        expect(graph()?.querySelector('[data-box-place]')).not.toBeNull()
      );
      const flow = graph()!;
      expect(hiding('graph')).toEqual(ON);
      expect(hiding('dagboard')).toEqual(ON);

      // Graph off: the graph, still mounted
      await click(button('Graph'));
      expect(split().dataset.view).toBe('dagboard');
      expect(hiding('graph')).toEqual(OFF);
      expect(hiding('dagboard')).toEqual(ON);
      expect(graph()).toBe(flow);

      // The graph alone: the dagboard, which the browser still prints
      await showView('Graph');
      expect(hiding('graph')).toEqual(ON);
      expect(hiding('dagboard')).toEqual(OFF);
      expect(pane('dagboard').className).toContain('shown-during-browser-print');

      await showView('Split');
      expect(hiding('graph')).toEqual(ON);
      expect(hiding('dagboard')).toEqual(ON);
      expect(graph()).toBe(flow);
    });

    it('offers the minimap only in the expanded graph, the editor’s too, and never in the split, where the zoom bar shows it', async () => {
      const toggle = (label: string) =>
        graph()?.querySelector<HTMLButtonElement>(
          `[data-tour='graph-view-controls'] button[aria-label='${label}']`
        ) ?? null;
      await openPage();
      await showView('Split');
      await waitForPage(() => expect(graph()).not.toBeNull());
      expect(minimap()).toBeNull();
      expect(
        graph()!.querySelector("[data-tour='graph-view-controls']")
      ).not.toBeNull();
      expect(toggle('Show the minimap')).toBeNull();
      expect(
        graph()!.querySelector("[data-tour='dagboard-graph-minimap']")
      ).toBeNull();

      // Hidden until the viewer shows it, and then as they left it
      await showView('Graph');
      expect(minimap()).toBeNull();
      await click(toggle('Show the minimap')!);
      expect(minimap()).not.toBeNull();
      await showView('Split');
      expect(minimap()).toBeNull();

      // the editor's, whose Reset layout and lock are in the zoom bar's ⋯ menu
      await click(button('Edit'));
      await waitForPage(() =>
        expect(document.querySelector("[aria-label='Edit node']")).not.toBe(
          null
        )
      );
      expect(minimap()).toBeNull();
      expect(toggle('More graph controls')).not.toBeNull();
      expect(
        graph()!.querySelector("[aria-label='Reset graph layout']")
      ).toBeNull();
      await click(expandButton()!);
      expect(minimap()).not.toBeNull();
      escape();
      expect(shownView()).toBe('split');
      expect(minimap()).toBeNull();
    });

    it('leaves the expanded graph for the split first, and then the full view, as Escape is pressed', async () => {
      await openPage();
      await showView('Graph');
      act(() => useLayoutStore.getState().setDashboardFullView(true));

      escape();
      expect(shownView()).toBe('split');
      expect(useLayoutStore.getState().dashboardFullView).toBe(true);

      escape();
      expect(useLayoutStore.getState().dashboardFullView).toBe(false);
    });

    it("leaves the expanded graph, and then the full view, as Escape is pressed while a card of the first-app tutorial shows beside the page", async () => {
      await openPage();
      await showView('Graph');
      act(() => useLayoutStore.getState().setDashboardFullView(true));
      // Its first step, whose card shows at the foot of the page, with no anchor in the graph
      act(() => {
        useFirstAppStore
          .getState()
          .offer(dagboardKey('local', 'mine', 'prices'));
        useFirstAppStore.getState().start();
      });
      const card = () => document.querySelector('[data-first-app]');
      await waitForPage(() => expect(card()).not.toBeNull());
      expect(card()!.getAttribute('role')).toBe('dialog');

      escape();
      expect(shownView()).toBe('split');
      expect(useLayoutStore.getState().dashboardFullView).toBe(true);

      escape();
      expect(useLayoutStore.getState().dashboardFullView).toBe(false);
      expect(card()).not.toBeNull();
      act(() => useFirstAppStore.getState().end());
    });

    it("keeps the size the viewer gives it, from 20 to 80 %, which the divider's keys and pointer change and its double-click resets", async () => {
      await openPage();
      await showView('Split');
      expect(size()).toBe('50');

      // the arrow keys, and Shift for bigger steps, between 20 and 80 %
      press('ArrowDown');
      expect(size()).toBe('52');
      press('ArrowUp', true);
      expect(size()).toBe('42');
      press('Home');
      expect(size()).toBe('20');
      press('ArrowUp');
      expect(size()).toBe('20');
      press('End');
      expect(size()).toBe('80');
      expect(localStorage.getItem(SPLIT_SIZE_KEY)).toBe('80');

      // a double-click puts it in the middle
      act(() => {
        separator()!.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true })
        );
      });
      expect(size()).toBe('50');
      expect(localStorage.getItem(SPLIT_SIZE_KEY)).toBe('50');

      // the pointer, from where the divider is: 500 px of 1,000
      const rect = (height: number) =>
        ({ width: 800, height, x: 0, y: 0, top: 0, left: 0 }) as DOMRect;
      vi.spyOn(pane('graph'), 'getBoundingClientRect').mockReturnValue(
        rect(500)
      );
      vi.spyOn(pane('dagboard'), 'getBoundingClientRect').mockReturnValue(
        rect(500)
      );
      pointer('pointerdown', 510, separator()!);
      pointer('pointermove', 610, separator()!);
      expect(size()).toBe('60');
      // clamped at 80 %, short of the bottom's snap
      pointer('pointermove', 890, separator()!);
      expect(size()).toBe('80');
      pointer('pointerup', 890, separator()!);
      pointer('pointermove', 700, separator()!);
      expect(size()).toBe('80');
      expect(localStorage.getItem(SPLIT_SIZE_KEY)).toBe('80');

      // the store clamps it too
      act(() => useLayoutStore.getState().setDashboardSplitSize(5));
      expect(size()).toBe('20');

      // and a new page reads the viewer's
      act(() => useLayoutStore.getState().setDashboardSplitSize(64.25));
      vi.resetModules();
      const { default: freshStore } = await import(
        '../core/hooks/useLayoutStore.ts'
      );
      expect(freshStore.getState().dashboardSplitSize).toBe(64.3);
    });

    describe('the divider past its ends', () => {
      const hint = () =>
        document.querySelector<HTMLElement>(
          "[data-tour='dagboard-split-hint']"
        );
      const valueText = () => separator()!.getAttribute('aria-valuetext');
      const storedSize = () => useLayoutStore.getState().dashboardSplitSize;
      // The panes' heights, which jsdom doesn't lay out
      const panes = (graphHeight: number, dagboardHeight: number) => {
        const rect = (height: number) =>
          ({ width: 800, height, x: 0, y: 0, top: 0, left: 0 }) as DOMRect;
        vi.spyOn(pane('graph'), 'getBoundingClientRect').mockReturnValue(
          rect(graphHeight)
        );
        vi.spyOn(pane('dagboard'), 'getBoundingClientRect').mockReturnValue(
          rect(dagboardHeight)
        );
      };
      // Released, and the switch made after the frame that paints it
      const release = async (at: number, type = 'pointerup') => {
        pointer(type, at, separator()!);
        await act(() => switched());
      };

      it('closes the graph past the top, with a hint while it would, and keeps the size from before the drag', async () => {
        await openPage();
        await showView('Split');
        panes(500, 500);

        // within the ends, it resizes, with no hint
        pointer('pointerdown', 510, separator()!);
        pointer('pointermove', 410, separator()!);
        expect(size()).toBe('40');
        expect(hint()).toBeNull();

        // under 10 % of the height, the graph fades under the hint, and the divider stays at 20 %
        pointer('pointermove', 100, separator()!);
        expect(size()).toBe('20');
        expect(hint()!.dataset.snap).toBe('close');
        expect(hint()!.textContent).toBe('Release to close the graph');
        expect(pane('graph').contains(hint())).toBe(true);
        expect(valueText()).toBe('Release to close the graph');

        // back within the ends, no hint, and released there, it just resizes
        pointer('pointermove', 400, separator()!);
        expect(hint()).toBeNull();
        await release(400);
        expect(shownView()).toBe('split');
        expect(size()).toBe('39');

        // released past the top: the dagboard alone, Graph off, and the size from before the drag
        panes(390, 610);
        pointer('pointerdown', 400, separator()!);
        pointer('pointermove', 80, separator()!);
        expect(hint()!.dataset.snap).toBe('close');
        await release(80);
        expect(shownView()).toBe('dagboard');
        expect(pressed('Graph')).toBe(false);
        expect(hint()).toBeNull();
        expect(storedSize()).toBe(39);
        expect(localStorage.getItem(SPLIT_SIZE_KEY)).toBe('39');

        // so Graph on opens the split as it was
        await click(button('Graph'));
        expect(shownView()).toBe('split');
        expect(size()).toBe('39');
      });

      it('closes the graph within 48 px of the top, however tall the split, and a cancelled drag does nothing', async () => {
        await openPage();
        await showView('Split');
        panes(200, 200);

        // 45 px of 400 is over 10 %
        pointer('pointerdown', 210, separator()!);
        pointer('pointermove', 55, separator()!);
        expect(hint()!.dataset.snap).toBe('close');
        // a cancelled drag leaves the split as it was
        await release(55, 'pointercancel');
        expect(shownView()).toBe('split');
        expect(hint()).toBeNull();
        expect(size()).toBe('50');

        pointer('pointerdown', 210, separator()!);
        pointer('pointermove', 55, separator()!);
        await release(55);
        expect(shownView()).toBe('dagboard');
        expect(storedSize()).toBe(50);
      });

      it('expands the graph past the bottom, with its hint over the dagboard, until Escape gives back the split as it was', async () => {
        await openPage();
        await showView('Split');
        panes(500, 500);

        pointer('pointerdown', 510, separator()!);
        pointer('pointermove', 960, separator()!);
        expect(size()).toBe('80');
        expect(hint()!.dataset.snap).toBe('expand');
        expect(hint()!.textContent).toBe('Release to expand the graph');
        expect(pane('dagboard').contains(hint())).toBe(true);
        await release(960);
        expect(shownView()).toBe('graph');
        expect(pressed('Graph')).toBe(true);
        expect(expandButton()!.getAttribute('aria-pressed')).toBe('true');
        expect(hint()).toBeNull();
        expect(storedSize()).toBe(50);

        escape();
        expect(shownView()).toBe('split');
        expect(size()).toBe('50');
      });

      it('in edit mode, closes the graph to the layout editor alone', async () => {
        await openPage();
        await showView('Split');
        await click(button('Edit'));
        expect(editMode()).toBe('graph');
        expect(shownView()).toBe('split');
        panes(500, 500);

        pointer('pointerdown', 510, separator()!);
        pointer('pointermove', 50, separator()!);
        await release(50);
        expect(editMode()).toBe('layout');
        expect(shownView()).toBe('dagboard');
        expect(pressed('Edit')).toBe(true);
        expect(pressed('Graph')).toBe(false);
        expect(storedSize()).toBe(50);
      });

      it('closes the graph as Home is pressed again at 20 %, and expands it as End is at 80 %, which the divider says, with the size from before the first press', async () => {
        await openPage();
        await showView('Split');
        expect(valueText()).toBe('50 %');

        press('Home');
        expect(size()).toBe('20');
        expect(valueText()).toBe('20 %, Home again closes the graph');
        press('Home');
        await act(() => switched());
        expect(shownView()).toBe('dagboard');
        expect(pressed('Graph')).toBe(false);
        expect(storedSize()).toBe(50);

        await click(button('Graph'));
        expect(size()).toBe('50');
        press('End');
        expect(valueText()).toBe('80 %, End again expands the graph');
        press('End');
        await act(() => switched());
        expect(shownView()).toBe('graph');
        expect(storedSize()).toBe(50);

        // at 20 % by the arrow keys, Home closes it there
        escape();
        press('ArrowUp', true);
        press('ArrowUp', true);
        press('ArrowUp', true);
        expect(size()).toBe('20');
        press('Home');
        await act(() => switched());
        expect(shownView()).toBe('dagboard');
        expect(storedSize()).toBe(20);
      });
    });

    it('stacks the split, the graph above, on a wide window too, and has no split below 768 px, where only edit mode shows the graph', async () => {
      windowOf(1600);
      await openPage();
      await showView('Split');
      expect(split().dataset.view).toBe('split');
      expect(split().style.flexDirection).toBe('column');
      expect(separator()!.getAttribute('aria-orientation')).toBe('horizontal');
      press('ArrowDown');
      expect(size()).toBe('52');
      press('ArrowUp');
      expect(size()).toBe('50');

      act(() => root.unmount());
      renewRoot();
      windowOf(700);
      await openPage();
      // A phone's screen only reads the dagboard: no Graph, and no graph, though it was left on
      expect(
        document.querySelector("[data-tour='dagboard-toolbar-graph']")
      ).toBeNull();
      expect(split().dataset.view).toBe('dagboard');
      // Edit mode's Graph, on from before the window narrowed, shows the graph alone, with
      // nothing to expand, and no minimap
      act(() =>
        useLayoutStore.setState({
          dashboardEditMode: 'graph',
          dashboardGraphShown: true,
        })
      );
      await waitForPage(() => expect(pressed('Graph')).toBe(true));
      expect(useLayoutStore.getState().dashboardSplit).toBe(true);
      expect(split().dataset.view).toBe('graph');
      expect(separator()).toBeNull();
      await waitForPage(() => expect(graph()).not.toBeNull());
      expect(expandButton()).toBeNull();
      expect(minimap()).toBeNull();
    });

    it('links a node and its panel both ways in the split, highlighting the other and scrolling it into view, and nowhere else', async () => {
      const scrollIntoView = vi.fn();
      HTMLElement.prototype.scrollIntoView = scrollIntoView;
      try {
        await openPage();
        await showView('Split');
        const box = (nodeId: number) =>
          graph()!.querySelector<HTMLElement>(
            `[data-box-place='${nodeId}'] [data-tour='graph-node']`
          );
        await waitForPage(() => expect(box(3)).not.toBeNull());
        const chart = document.querySelector<HTMLElement>(
          "[data-tour^='viz-widget-'][data-tour$='-3']"
        )!;
        const input = document.querySelector<HTMLElement>(
          "[data-tour='input-widget-wrapper-1']"
        )!;
        const linked = () =>
          [...document.querySelectorAll<HTMLElement>('[data-linked]')].map(
            (element) =>
              element.dataset.tour === 'graph-node'
                ? `node ${element.closest<HTMLElement>('[data-box-place]')!.dataset.boxPlace}`
                : element.dataset.tour
          );

        // a node: its panel, scrolled into view
        await click(box(3)!);
        expect(linked()).toEqual(['node 3', chart.dataset.tour]);
        expect(scrollIntoView.mock.contexts).toEqual([chart]);

        // a panel: its node, and the dagboard doesn't move
        await click(input.querySelector('input')!);
        expect(linked()).toEqual(['node 1', 'input-widget-wrapper-1']);
        expect(scrollIntoView).toHaveBeenCalledTimes(1);

        // the graph's empty pane clears it
        await click(graph()!.querySelector("[data-tour='graph-view-pane']")!);
        expect(linked()).toEqual([]);

        // a function has no panel
        await click(box(2)!);
        expect(linked()).toEqual(['node 2']);

        // the dagboard alone links nothing
        await showView('Dagboard');
        expect(linked()).toEqual([]);
        await click(chart);
        expect(linked()).toEqual([]);
        expect(useLinkedSelection.getState().linked).toBe(false);
      } finally {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
      }
    });

    it('shows the editor above the editable dagboard in Split with Edit on, and either alone', async () => {
      await openPage();
      await click(button('Edit'));
      await showView('Split');
      expect(editMode()).toBe('graph');
      await waitForPage(() =>
        expect(document.querySelector("[aria-label='Edit node']")).not.toBe(
          null
        )
      );
      expect(shown('graph') && shown('dagboard')).toBe(true);
      expect(
        document.querySelector("[data-tour='widget-edit']")
      ).not.toBeNull();

      await showView('Graph');
      expect(editMode()).toBe('graph');
      expect(shown('graph')).toBe(true);
      expect(shown('dagboard')).toBe(false);

      await showView('Dagboard');
      expect(editMode()).toBe('layout');
      expect(shown('graph')).toBe(false);
      expect(shown('dagboard')).toBe(true);

      // Graph opens the editor as it was closed, expanded here, and from the split, split
      await click(button('Graph'));
      expect(editMode()).toBe('graph');
      expect(split().dataset.view).toBe('graph');
      await showView('Split');
      await showView('Dagboard');
      await click(button('Graph'));
      expect(editMode()).toBe('graph');
      expect(split().dataset.view).toBe('split');

      // Edit off keeps the view
      await showView('Graph');
      await click(button('Edit'));
      expect(editMode()).toBeUndefined();
      expect(split().dataset.view).toBe('graph');
    });

    it("has no split without the shell's toolbar, as in studio", async () => {
      await openPage({ slots: {} });
      act(() => useLayoutStore.getState().setDashboardGraphShown(true));
      expect(split().dataset.view).toBe('dagboard');
      expect(document.querySelector("[data-tour='dagboard-graph-pane']")).toBe(
        null
      );
    });
  });

  describe("a box's and a wire's run details", () => {
    // The drawer's content, which shows while it's open
    const panel = () =>
      document.querySelector<HTMLElement>(
        "[data-tour='dagboard-inspect-panel'] .mantine-Drawer-content"
      );
    const state = () =>
      panel()!.querySelector<HTMLElement>("[data-tour='inspect-state']")!;
    // The panel's title: the box's or the wire's name
    const title = () =>
      panel()!.querySelector("[data-tour='inspect-title']")!.textContent;
    const values = () => [
      ...panel()!.querySelectorAll<HTMLElement>("[data-tour='inspect-value']"),
    ];
    // What a value's read-only fields hold
    const fieldsOf = (value: HTMLElement) =>
      [
        ...value.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
          'input, textarea'
        ),
      ].map((field) => ({ value: field.value, readOnly: field.readOnly }));
    const box = (nodeId: number) =>
      graph()?.querySelector<HTMLElement>(
        `[data-box-place='${nodeId}'] [data-tour='graph-node']`
      ) ?? null;
    // The compact graph's wire from one box to another
    const wire = (source: number, target: number) =>
      graph()?.querySelector<SVGGElement>(
        `[data-wire-id='${source}-${target}']`
      ) ?? null;
    const wireState = (source: number, target: number) =>
      wire(source, target)!
        .querySelector('[data-wire-state]')!
        .getAttribute('data-wire-state');
    const scalar = (text: string) => ({ scalar: { string: text } });
    // A wire is an SVG group, which has no click() of its own
    const clickWire = (element: Element) =>
      act(async () => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    const textOf = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
      });

    // node 2 upper-cases 'hello', and says so in its log
    const UPPER: NodeResultsJson = {
      id: 2,
      inputs: { items: [{ name: 'text', value: scalar('hello') }] },
      results: { items: [{ name: '', value: scalar('HELLO') }] },
      logs: [{ type: 'STDOUT', message: 'upper-casing hello' }],
    };

    // Renders the page with the shell's toolbar, runs the dagboard, whose stream sends `results`,
    // and shows the graph above it, with results on demand when given
    const openRun = async (
      results: NodeResultsJson[] = [UPPER],
      dagboardResults?: DagboardResults
    ) => {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage(
        { computeStream },
        {
          slots: { dagboardToolbar: true, dagboardResults },
          storage: SHARING,
        }
      );
      await waitForPage(() => expect(calls).toHaveLength(1));
      act(() => {
        calls[0]!.send(
          { computationUuid: 'c-1' },
          ...results.map((nodeResults) => ({ results: nodeResults }))
        );
        calls[0]!.end();
      });
      await waitForPage(() =>
        expect(container.textContent).toContain('Upper case')
      );
      await showView('Split');
      await waitForPage(() => expect(box(2)).not.toBeNull());
      return { calls };
    };

    it("offers a brick's View Code on its box's right-click out of edit mode, as in it, which opens its page in a new tab", async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      try {
        await openRun();
        act(() => {
          box(2)!.dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
          );
        });
        const item = (text: string) =>
          [...document.querySelectorAll<HTMLElement>('button')].find(
            (b) => b.textContent === text
          );
        await waitForPage(() => expect(item('View Code')).toBeDefined());
        // edit mode's own actions stay in edit mode
        expect(item('Replace brick…')).toBeUndefined();
        await click(item('View Code')!);
        await waitForPage(() => expect(open).toHaveBeenCalledOnce());
        expect(open.mock.calls[0]![0]).toMatch(/upper/);
        expect(open.mock.calls[0]![1]).toBe('_blank');
      } finally {
        open.mockRestore();
      }
    });

    it("opens on a box with its state and time, its logs, then its outputs and its inputs, read-only, and another box's in its place", async () => {
      await openRun();
      expect(panel()).toBeNull();

      await click(box(2)!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(title()).toBe('upper');
      expect(panel()!.textContent).toContain('Logic Brick');
      expect(state().dataset.state).toBe('done');
      expect(state().textContent).toMatch(/^Done in \d+\.\ds$/);
      expect(panel()!.textContent).toContain('upper-casing hello');
      const text = panel()!.textContent!;
      expect(text.indexOf('Logs')).toBeLessThan(text.indexOf('Outputs'));
      expect(text.indexOf('Outputs')).toBeLessThan(text.indexOf('Inputs'));
      // what it shows, from which run, and what each section is
      expect(
        panel()!.querySelector("[data-tour='inspect-intro']")!.textContent
      ).toMatch(/^How this box ran .*, in the dagboard’s last run of it, at .+\.$/);
      expect(
        [...panel()!.querySelectorAll("[data-tour='inspect-section']")].map(
          (section) => section.firstElementChild!.textContent
        )
      ).toEqual([
        // A brick's code first, with what opens it in the code editor
        'CodeWhat this brick runs. The code editor changes it, and runs it on its own.Open in the code editor',
        'Last runIts state, and how long it took from the start of the run.',
        'LogsWhat its code printed as it ran, its errors in red.',
        'OutputsWhat it returned, which its wires carry on.',
        'InputsWhat its wires brought it: the inputs’ values and the other bricks’ outputs.',
      ]);
      const [output, input] = values();
      expect(output!.textContent).toContain('Value');
      expect(fieldsOf(output!)).toEqual([{ value: 'HELLO', readOnly: true }]);
      expect(input!.dataset.name).toBe('text');
      expect(fieldsOf(input!)).toEqual([{ value: 'hello', readOnly: true }]);
      // beside the graph, which a click still reaches
      expect(panel()!.querySelector('.mantine-Drawer-overlay')).toBeNull();

      // an input's outputs, and no inputs of its own
      await click(box(1)!);
      await waitForPage(() => expect(panel()!.textContent).toContain('Input'));
      expect(panel()!.textContent).not.toContain('Inputs');

      await click(
        panel()!.querySelector<HTMLButtonElement>('.mantine-Drawer-close')!
      );
      await waitForPage(() => expect(panel()).toBeNull());
    });

    it("opens no run details from the editor's ⋮ on a box, which opens its editor alone, while a click on the box still does", async () => {
      await openRun();
      await click(button('Edit'));
      const editNode = () =>
        box(2)?.querySelector<HTMLElement>("[aria-label='Edit node']") ?? null;
      await waitForPage(() => expect(editNode()).not.toBeNull());

      await click(editNode()!);
      await waitForPage(() =>
        expect(document.querySelector('.mantine-Modal-content')).not.toBeNull()
      );
      expect(panel()).toBeNull();
      act(() => modals.closeAll());
      await waitForPage(() =>
        expect(document.querySelector('.mantine-Modal-content')).toBeNull()
      );

      await click(box(2)!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(title()).toBe('upper');
      await click(button('Edit'));
    });

    it("shows a failed brick's error and logs, which the error warning's details open, and its wires failed in words too", async () => {
      await openRun([
        {
          id: 2,
          inputs: { items: [{ name: 'text', value: scalar('') }] },
          error: {
            code: 'ValueError',
            message: 'no text',
            details: { stacktrace: 'Traceback: upper.py, line 3' },
          },
          logs: [{ type: 'STDERR', message: 'reading the text' }],
        },
      ]);
      const details = () =>
        document.querySelector<HTMLElement>(
          "[data-tour='dagboard-error-details-button']"
        );
      await waitForPage(() => expect(details()).not.toBeNull());

      await click(details()!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(title()).toBe('upper');
      expect(state().dataset.state).toBe('failed');
      expect(state().textContent).toMatch(/^Failed in \d+\.\ds$/);
      expect(panel()!.textContent).toContain('Error ValueError: no text');
      expect(panel()!.textContent).toContain('Traceback: upper.py, line 3');
      expect(panel()!.textContent).toContain('reading the text');
      // the error takes the outputs' place
      expect(panel()!.textContent).not.toContain('Outputs');

      // its wires: red, and said so, as the box keeps its red border
      await waitForPage(() => expect(wire(2, 3)).not.toBeNull());
      expect(wireState(2, 3)).toBe('failed');
      expect(wire(2, 3)!.querySelector('title')!.textContent).toBe('Failed');
      expect(box(2)!.dataset.runState).toBe('failed');
      expect(wireState(1, 2)).toBe('done');

      await clickWire(wire(2, 3)!);
      await waitForPage(() =>
        expect(panel()!.textContent).toContain('Its source failed')
      );
      expect(title()).toBe('upper → Upper');
      expect(state().dataset.state).toBe('failed');
    });

    it('opens on a wire with the value it carries and its type', async () => {
      await openRun();
      await waitForPage(() => expect(wire(2, 4)).not.toBeNull());
      expect(wireState(2, 4)).toBe('done');
      expect(wire(2, 4)!.getAttribute('aria-label')).toBe('Wire 2 upper → 4 Upper again: Done');

      await clickWire(wire(2, 4)!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(title()).toBe('upper → Upper again');
      expect(panel()!.textContent).toContain('Wire');
      expect(
        panel()!.querySelector("[data-tour='inspect-intro']")!.textContent
      ).toMatch(/^The value this wire carried from upper in the dagboard’s last run of it, at .+\.$/);
      expect(panel()!.textContent).toContain(
        'The output of upper that it carries to Upper again.'
      );
      expect(state().textContent).toBe('Done');
      const [carried] = values();
      expect(carried!.textContent).toContain('str');
      expect(fieldsOf(carried!)).toEqual([{ value: 'HELLO', readOnly: true }]);
    });

    // A library's brick was titled by its function id, `_root.lib/examples/db.sqlite.query`
    // (follow-up to)
    it("names a brick as its box does, in a box's title and a wire's, and nowhere by its function id", async () => {
      await openRun();
      await click(box(2)!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(title()).toBe('upper');
      expect(box(2)!.textContent).toContain('upper');
      expect(panel()!.textContent).not.toContain('test.shared');

      await waitForPage(() => expect(wire(2, 3)).not.toBeNull());
      await clickWire(wire(2, 3)!);
      await waitForPage(() => expect(title()).toBe('upper → Upper'));
      expect(panel()!.textContent).not.toContain('test.shared');
    });

    it('says a node’s outputs come once the graph has read them, and offers a run with them added once that read is cancelled', async () => {
      // the run answers only the nodes in view, and the graph reads the Echo tab's, left out
      const { calls } = await openRun([UPPER], fakeDagboardResults());
      await waitForPage(() => expect(calls).toHaveLength(2));
      expect(Object.keys(calls[1]!.req.dag!.nodes!)).toEqual(['5', '6']);
      const missing = () =>
        panel()!.querySelector<HTMLElement>("[data-tour='inspect-missing']");
      await click(box(5)!);
      await waitForPage(() => expect(panel()).not.toBeNull());
      expect(panel()!.textContent).toContain('Echo input');
      expect(state().textContent).toBe('Running');
      expect(panel()!.textContent).toContain('They come once it’s done.');
      expect(missing()).toBeNull();

      // cancelled, the read leaves them out
      const cancel = () =>
        document.querySelector<HTMLButtonElement>(
          "[data-tour='dagboard-run-cancel-button']"
        );
      await waitForPage(() => expect(cancel()).not.toBeNull(), 3000);
      await click(cancel()!);
      await waitForPage(() => expect(missing()).not.toBeNull());
      expect(state().textContent).toBe('Cancelled before it finished');
      expect(missing()!.textContent).toContain('This run didn’t return them.');

      await click(
        missing()!.querySelector("[data-tour='inspect-run-with-outputs']")!
      );
      await waitForPage(() => expect(calls).toHaveLength(3));
      expect(Object.keys(calls[2]!.req.dag!.nodes!)).toContain('5');
      act(() => {
        calls[2]!.send(
          { computationUuid: 'c-3' },
          {
            results: {
              id: 5,
              results: { items: [{ name: '', value: scalar('echo') }] },
            },
          }
        );
        calls[2]!.end();
      });
      await waitForPage(() => expect(values()).toHaveLength(1));
      expect(fieldsOf(values()[0]!)).toEqual([
        { value: 'echo', readOnly: true },
      ]);
      expect(missing()).toBeNull();
    });

    it('shows a big table a page at a time, and downloads it all as CSV', async () => {
      const rows = Array.from({ length: 120 }, (_, i) => i);
      await openRun([
        {
          ...UPPER,
          results: {
            items: [
              {
                name: '',
                value: {
                  dataframe: {
                    rowsIndex: {
                      dimensions: [
                        {
                          name: 'n',
                          size: rows.length,
                          values: { ints: { items: rows.map(String) } },
                        },
                      ],
                    },
                    colsIndex: {
                      dimensions: [
                        { size: 1, values: { strings: { items: ['word'] } } },
                      ],
                    },
                    arrays: [{ strings: { items: rows.map((i) => `w,${i}`) } }],
                  },
                },
              },
            ],
          },
        },
      ]);
      await click(box(2)!);
      await waitForPage(() => expect(values()).not.toHaveLength(0));
      const table = values()[0]!;
      expect(table.textContent).toContain('dataframe');
      expect(table.textContent).toContain('Rows 1–50 of 120');
      const pages = table.querySelector<HTMLElement>(
        "[aria-label='Pages of Value']"
      )!;
      const pageButton = (n: number) =>
        [...pages.querySelectorAll<HTMLButtonElement>('button')].find(
          (button) => button.textContent === `${n}`
        )!;
      await click(pageButton(3));
      await waitForPage(() =>
        expect(values()[0]!.textContent).toContain('Rows 101–120 of 120')
      );

      // collapsing the table hides its pager and row count too, and opening it shows them again,
      // on the same page
      const header = () =>
        values()[0]!.querySelector<HTMLButtonElement>(
          '.mantine-Accordion-control'
        )!;
      const pager = () =>
        values()[0]!.querySelector("[aria-label='Pages of Value']");
      await click(header());
      await waitForPage(() => expect(pager()).toBeNull());
      expect(values()[0]!.textContent).not.toContain('Rows');
      expect(header().getAttribute('aria-expanded')).toBe('false');
      await click(header());
      await waitForPage(() => expect(pager()).not.toBeNull());
      expect(values()[0]!.textContent).toContain('Rows 101–120 of 120');

      // Kept after the test, since the download revokes its URL 40 s later, while later tests run
      const createObjectURL = vi.fn((_blob: Blob) => 'blob:table');
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
      let savedAs: string | undefined;
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function (this: HTMLAnchorElement) {
          savedAs = this.download;
        }
      );
      await click(values()[0]!.querySelector("[aria-label='Download Value']")!);
      expect(savedAs).toBe('upper.csv');
      const csv = await textOf(createObjectURL.mock.calls[0]![0]);
      const lines = csv.trimEnd().split('\r\n');
      expect(lines).toHaveLength(121);
      expect(lines[0]).toBe('n,word');
      expect(lines[120]).toBe('119,"w,119"');
    });

    describe("the error banner's Show in graph", () => {
      afterEach(() => {
        act(() => {
          useLayoutStore.getState().setDashboardEditMode(undefined);
          useLayoutStore.setState({ dashboardSplit: true });
          useShownInGraph.setState({
            request: undefined,
            selected: undefined,
            backEntry: false,
          });
        });
      });

      const graphButton = () =>
        document.querySelector<HTMLElement>(
          "[data-tour='dagboard-error-graph-button']"
        );
      const detailsButton = () =>
        document.querySelector<HTMLElement>(
          "[data-tour='dagboard-error-details-button']"
        );
      const nodeLink = (nodeId: number) =>
        document.querySelector<HTMLElement>(
          `[data-tour='dagboard-error-node-link'][data-node-id='${nodeId}']`
        );
      const pulses = (nodeId: number) =>
        box(nodeId)!
          .closest('[data-box-place]')!
          .querySelector("[data-tour='graph-node-pulse']") !== null;
      const viewport = () =>
        graph()!.querySelector<HTMLElement>(
          "[data-tour='graph-view-pane'] > div"
        )!.style.transform;
      // Whether the node's box is in the graph's pane, which has a size here, from its place, its
      // size, which the read-only graph gives it and the editor measures, and the layer's transform
      const inView = (nodeId: number) => {
        const [x, y, zoom] =
          /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/
            .exec(viewport())!
            .slice(1)
            .map(Number) as [number, number, number];
        const place = box(nodeId)!.closest<HTMLElement>('[data-box-place]')!;
        const left = parseFloat(place.style.left) * zoom + x;
        const top = parseFloat(place.style.top) * zoom + y;
        const width = parseFloat(box(nodeId)!.style.width) || place.offsetWidth;
        const height =
          parseFloat(box(nodeId)!.style.height) || place.offsetHeight;
        return (
          left >= 0 &&
          top >= 0 &&
          left + width * zoom <= GRAPH_PANE.width &&
          top + height * zoom <= GRAPH_PANE.height
        );
      };

      // Renders the page with the shell's toolbar, or the slots given, whose run fails at node 2,
      // with its error and its log, and waits for the banner
      const openFailing = async (
        slots: ShellSlots = { dagboardToolbar: true }
      ) => {
        const { computeStream, calls } = fakeComputeStream();
        const { router } = await renderPage(
          { computeStream },
          { slots, storage: SHARING }
        );
        await waitForPage(() => expect(calls).toHaveLength(1));
        act(() => {
          calls[0]!.send(
            { computationUuid: 'c-1' },
            {
              results: {
                id: 2,
                inputs: { items: [{ name: 'text', value: scalar('') }] },
                error: { code: 'ValueError', message: 'no text' },
                logs: [{ type: 'STDERR', message: 'reading the text' }],
              },
            }
          );
          calls[0]!.end();
        });
        await waitForPage(() => expect(detailsButton()).not.toBeNull());
        return { router };
      };

      it('opens the split from the dagboard, selects the failed brick, its panel too, fits the view to it and its input, pulses it once, and opens its details', async () => {
        await openFailing();
        expect(shownView()).toBe('dagboard');
        expect(graphButton()!.textContent).toBe('Show in graph');
        expect(nodeLink(2)!.textContent).toBe('2 test/shared/examples/upper');

        await click(graphButton()!);
        expect(shownView()).toBe('split');
        // a detour, which leaves the viewer's choice
        expect(localStorage.getItem(GRAPH_SHOWN_KEY)).toBe('false');
        await waitForPage(() => expect(box(2)?.dataset.shown).toBe('true'));
        expect(box(2)!.dataset.linked).toBe('true');
        expect(pulses(2)).toBe(true);
        expect(pulses(1)).toBe(false);
        await waitForPage(() => {
          expect(inView(2)).toBe(true);
          expect(inView(1)).toBe(true);
        });
        await waitForPage(() => expect(panel()).not.toBeNull());
        expect(title()).toBe('upper');
        expect(state().dataset.state).toBe('failed');
        expect(panel()!.textContent).toContain('reading the text');

        // a click in the graph ends the selection
        await click(graph()!.querySelector("[data-tour='graph-view-pane']")!);
        expect(box(2)!.dataset.shown).toBeUndefined();
      });

      it('opens the graph as it was closed, expanded here, with the failed brick selected', async () => {
        await openFailing();
        await showView('Graph');
        await click(button('Graph'));
        expect(shownView()).toBe('dagboard');

        await click(graphButton()!);
        expect(shownView()).toBe('graph');
        await waitForPage(() => expect(box(2)?.dataset.shown).toBe('true'));
        await waitForPage(() => expect(inView(2)).toBe(true));
        expect(pulses(2)).toBe(true);
        await waitForPage(() => expect(panel()).not.toBeNull());
        expect(state().dataset.state).toBe('failed');
      });

      it("keeps the graph as it shows, expanded here, where a node's line in the banner shows that node", async () => {
        await openFailing();
        await showView('Graph');
        await waitForPage(() => expect(box(1)).not.toBeNull());
        await waitForPage(() => expect(viewport()).toMatch(/scale/));
        const before = viewport();

        await click(nodeLink(2)!);
        expect(shownView()).toBe('graph');
        await waitForPage(() => expect(box(2)?.dataset.shown).toBe('true'));
        await waitForPage(() => expect(viewport()).not.toBe(before));
        await waitForPage(() => expect(inView(2)).toBe(true));
        expect(pulses(2)).toBe(true);
        await waitForPage(() => expect(panel()).not.toBeNull());
        expect(state().dataset.state).toBe('failed');
      });

      it("in edit mode, opens edit mode's Graph, the editor, with the same", async () => {
        await openFailing();
        await click(button('Edit'));
        expect(editMode()).toBe('layout');

        await click(graphButton()!);
        expect(editMode()).toBe('graph');
        expect(shownView()).toBe('split');
        await waitForPage(() => expect(box(2)?.dataset.shown).toBe('true'));
        expect(pulses(2)).toBe(true);
        await waitForPage(() => expect(inView(2)).toBe(true));
        await waitForPage(() => expect(panel()).not.toBeNull());
        expect(state().dataset.state).toBe('failed');
      });

      it("isn't offered on a phone, where the dagboard is only read and shows no graph", async () => {
        // a phone: under 48em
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
        await openFailing();
        // The banner shows, with its Details, and no Show in graph
        await waitForPage(() => expect(detailsButton()).not.toBeNull());
        expect(graphButton()).toBeNull();
        expect(nodeLink(2)).toBeNull();
        expect(shownView()).toBe('dagboard');
      });

      it("isn't offered out of edit mode without the toolbar, as in studio, and in edit mode opens edit mode's Graph in the dagboard's place", async () => {
        await openFailing({});
        expect(graphButton()).toBeNull();
        expect(nodeLink(2)).toBeNull();

        act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
        await waitForPage(() => expect(graphButton()).not.toBeNull());
        await click(graphButton()!);
        expect(editMode()).toBe('graph');
        await waitForPage(() => expect(box(2)?.dataset.shown).toBe('true'));
        await waitForPage(() => expect(panel()).not.toBeNull());
        expect(state().dataset.state).toBe('failed');
      });
    });
  });
});

// Tab goes to the dagboard's next tab only while the focus is on nothing, and leaves every focusable
// part of the page to the browser, so none of them traps it
describe("Tab and the dagboard's tabs", () => {
  afterEach(graphOff);

  const activeTab = () =>
    document.querySelector("[role='tab'][aria-selected='true']")?.textContent;
  const pressTab = (target: Element) => {
    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      target.dispatchEvent(tab);
    });
    return tab.defaultPrevented;
  };

  it("leaves Tab to the browser on the split's handle, the graph, its boxes and a drawer's handle, on a dagboard with two tabs", async () => {
    await openPage();
    await showView('Split');
    const box = () =>
      graph()!.querySelector<HTMLElement>("[data-box-id][tabindex='0']");
    await waitForPage(() => expect(box()).not.toBeNull());
    // A drawer's handle, as the shell draws it beside the page
    const drawer = document.createElement('div');
    document.body.append(drawer);
    const drawerRoot = createRoot(drawer);
    act(() =>
      drawerRoot.render(
        <MantineProvider>
          <DrawerResizer
            side="left"
            name="menu"
            width={280}
            onResizing={() => {}}
          />
        </MantineProvider>
      )
    );
    try {
      const focusable = {
        'split handle': document.querySelector<HTMLElement>(
          "[role='separator'][aria-label='Resize the graph']"
        )!,
        'graph pane': graph()!.querySelector<HTMLElement>(
          "[data-tour='graph-view-pane']"
        )!,
        'graph box': box()!,
        'drawer handle': drawer.querySelector<HTMLElement>(
          "[data-testid='drawer-resizer']"
        )!,
      };
      expect(activeTab()).toBe('Upper case');
      const pressed = Object.entries(focusable).map(([name, element]) => {
        expect(element.tabIndex).toBe(0);
        act(() => element.focus());
        return [name, pressTab(element), activeTab()];
      });
      expect(pressed).toEqual([
        ['split handle', false, 'Upper case'],
        ['graph pane', false, 'Upper case'],
        ['graph box', false, 'Upper case'],
        ['drawer handle', false, 'Upper case'],
      ]);
    } finally {
      act(() => drawerRoot.unmount());
      drawer.remove();
    }
  });

  it('goes to the next tab, and back to the first, while the focus is on nothing', async () => {
    await openPage();
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.activeElement).toBe(document.body);
    expect(activeTab()).toBe('Upper case');
    expect(pressTab(document.body)).toBe(true);
    expect(activeTab()).toBe('Echo');
    expect(pressTab(document.body)).toBe(true);
    expect(activeTab()).toBe('Upper case');
  });
});
