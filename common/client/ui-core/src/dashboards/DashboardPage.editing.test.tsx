// @vitest-environment jsdom
// The dagboard page's toolbar: editing in place, and the ƒx tab of the Logic
// and Link Bricks with Graph off.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  connect,
  container,
  editMode,
  expandButton,
  graph,
  graphOff,
  handle,
  isDirty,
  NO_ORGS,
  openPage,
  renewRoot,
  root,
  shownView,
  showView,
  switched,
  toolbar,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { rem } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import {
  DAGBOARD_FUNCTION_ICON,
  DAGBOARD_INPUT_ICON,
  DAGBOARD_VIZ_ICON,
  LINK_BRICK_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FakePorts } from '../core/backend/fake-backend.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import { CORNER_CONTROLS_CLEARANCE } from '../core/overlays/corner-cards.ts';
import { useBrickDraft } from '../functions/brick-draft.ts';
import { LINK_BRICK_TEMPLATE } from '../functions/link-brick.ts';
import { newFunctionPage } from '../functions/utils/fn-utils.ts';
import { ADD_ITEMS, addLabel } from './edit-mode/AddMenu.tsx';
import { CANVAS_ADD_CLEARANCE } from './edit-mode/CanvasAdd.tsx';

describe('the toolbar', () => {
  afterEach(graphOff);

  describe('editing in place', () => {
    afterEach(() => {
      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
    });

    const tour = (id: string) =>
      document.querySelector<HTMLElement>(`[data-tour='${id}']`);
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const count = (selector: string) =>
      document.querySelectorAll(selector).length;
    // The page's +s, of which there's one, what it floats on, and how far up from its
    // corner
    const pluses = () => [
      ...document.querySelectorAll<HTMLElement>(
        "[data-tour='dagboard-add-floating']"
      ),
    ];
    const floatsOn = (plus: HTMLElement) =>
      plus.closest("[data-tour='dagboard-graph']")
        ? 'graph'
        : plus.closest("[data-tour='dagboard-pane']")
          ? 'dagboard'
          : undefined;
    // Its height above the corner, which a phone's tip sheet adds its own to while it shows
    const raised = (plus: HTMLElement) =>
      plus.parentElement!.style.bottom.replace(
        /^calc\((.*) \+ var\(--tip-sheet-height, 0px\)\)$/,
        '$1'
      );
    // The graph's own +, which it has no more: its top right has its tools only
    const graphsOwnPlus = () =>
      graph()!.querySelector(
        "[data-position='top-right'] [aria-haspopup='menu']"
      );
    const inputs = () => count("[data-tour^='input-widget-wrapper-']");
    const charts = () => count("[data-tour^='viz-widget-']");
    // The charts in the tab's panel at `index`
    const chartsIn = (index: number) =>
      tour(`output-panel-${index}`)!.querySelectorAll(
        "[data-tour^='viz-widget-']"
      ).length;
    // A press in the tab's panel at `index`, which selects it while Edit is on
    const pressIn = (index: number) =>
      act(() => {
        tour(`output-panel-${index}`)!.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true })
        );
      });
    const panels = () =>
      [...document.querySelectorAll("[data-tour^='output-panel-']")].filter(
        (panel) => /^output-panel-\d+$/.test(panel.getAttribute('data-tour')!)
      ).length;
    // The bricks the user can pick, as the catalog lists them
    const CATALOG: FakePorts['functionCatalog'] = {
      list: async () => ({
        items: {
          'test.shared/examples/lower': {
            doc: 'Lower case',
            inputs: [
              { name: 'text', spec: { dataType: { scalar: 'STRING' } } },
            ],
            outputs: [{ name: '', dataType: { scalar: 'STRING' } }],
          },
        },
      }),
    } as FakePorts['functionCatalog'];
    // The picker's options, as its list shows them
    const options = () =>
      [...document.querySelectorAll<HTMLElement>("[role='option']")].map(
        (option) => option.textContent ?? ''
      );
    // Opens the + menu, picks the kind in it and what its picker offers first, or the brick named
    // `brick`, and saves the editor, which adds the widget or brick. `viz-new-panel` is the Viz
    // Brick in a new panel.
    const add = async (
      plus: Element,
      kind: 'input' | 'logic' | 'link' | 'viz' | 'viz-new-panel',
      brick = 'lower'
    ) => {
      await click(plus);
      await waitForPage(() =>
        expect(tour(`dagboard-add-${kind}`)).not.toBeNull()
      );
      await click(tour(`dagboard-add-${kind}`)!);
      if (kind === 'logic' || kind === 'link') {
        const name = kind === 'logic' ? 'Logic Brick' : 'Link Brick';
        await waitForPage(() =>
          expect(modal()?.textContent).toContain(`Select ${name}`)
        );
        await click(modal()!.querySelector(`input[placeholder='${name} ID']`)!);
        const option = () =>
          [...document.querySelectorAll<HTMLElement>("[role='option']")].find(
            (o) => o.textContent?.includes(brick)
          );
        await waitForPage(() => expect(option()).toBeDefined());
        await click(option()!);
      } else {
        const card = kind === 'input' ? 'text-input' : 'text-output';
        await waitForPage(() =>
          expect(tour(`input-widget-card-${card}`)).not.toBeNull()
        );
        await click(tour(`input-widget-card-${card}`)!);
      }
      await waitForPage(() =>
        expect(tour('node-editor-save-button')).not.toBeNull()
      );
      await click(tour('node-editor-save-button')!);
      await waitForPage(() => expect(modal()).toBeNull());
    };

    it("has no edit footer, in the app or in studio: Edit keeps the dagboard as it is, with a + at the canvas's corner", async () => {
      const footer = () =>
        count(
          [
            "[data-tour^='dagboard-edit-mode-']",
            "[data-tour='cancel-edit-dashboard-button']",
            "[data-tour='reset-dashboard-button']",
            "[data-tour='new-input-widget-button']",
            "[data-tour='new-visualization-widget-button']",
          ].join(', ')
        );
      await openPage();
      expect(tour('dagboard-add-floating')).toBeNull();
      await click(button('Edit'));
      expect(footer()).toBe(0);
      expect(tour('dagboard-add-floating')).not.toBeNull();
      expect(container.textContent).toContain('Upper case');

      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
      act(() => root.unmount());
      renewRoot();
      await openPage({ slots: {} });
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(footer()).toBe(0);
      expect(tour('dagboard-add-floating')).not.toBeNull();
    });

    it("keeps what Tab scrolls into view clear of the +, with a scroll padding at the dagboard's bottom while Edit is on", async () => {
      // The dagboard's scroll area, around its root
      const padding = () =>
        getComputedStyle(
          document
            .getElementById('dashboard-root')!
            .closest('.mantine-ScrollArea-viewport')!
        ).scrollPaddingBottom;
      await openPage();
      expect(padding()).toBe('');
      await click(button('Edit'));
      expect(tour('dagboard-add-floating')).not.toBeNull();
      expect(padding()).toBe(CANVAS_ADD_CLEARANCE);
      await click(button('Edit'));
      expect(tour('dagboard-add-floating')).toBeNull();
      expect(padding()).toBe('');
    });

    it('keeps the notifications at the bottom right above the + while Edit is on', async () => {
      const clear = () =>
        document.documentElement.style.getPropertyValue(
          CORNER_CONTROLS_CLEARANCE
        );
      await openPage();
      expect(clear()).toBe('');
      await click(button('Edit'));
      expect(tour('dagboard-add-floating')).not.toBeNull();
      expect(clear()).toBe(CANVAS_ADD_CLEARANCE);
      await click(button('Edit'));
      expect(tour('dagboard-add-floating')).toBeNull();
      expect(clear()).toBe('');
    });

    it("puts a dagboard its handles narrowed back at the page's width, with that width's layout, once Edit is off", async () => {
      const { router } = await openPage();
      const inner = tour('dagboard-width')!;
      const resizable = inner.parentElement!;
      // jsdom lays nothing out: the dagboard is 1,340 px wide at its full width, else 635 px
      Object.defineProperty(inner, 'clientWidth', {
        get: () => (resizable.style.width === '100%' ? 1340 : 635),
      });
      const layout = () =>
        (router.state.location.search as Record<string, string>).layout;
      expect(resizable.style.width).toBe('100%');

      await click(button('Edit'));
      // The right handle, dragged 350 px to the left, which narrows it by 700 px, from a page
      // 1,340 px wide
      const offsetWidth = vi
        .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
        .mockReturnValue(1340);
      const right = resizable.lastElementChild!.children[1]!;
      act(() => {
        right.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, clientX: 1000 })
        );
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: 650 }));
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 650 }));
      });
      offsetWidth.mockRestore();
      expect(resizable.style.width).toMatch(/^47\.\d+%$/);
      await waitForPage(() => expect(layout()).toBe('sm'));

      await click(button('Edit'));
      expect(editMode()).toBeUndefined();
      expect(resizable.style.width).toBe('100%');
      await waitForPage(() => expect(layout()).toBe('xl'));

      // And Edit on again starts from the page's width
      await click(button('Edit'));
      expect(resizable.style.width).toBe('100%');
    });

    it("the + opens one menu of the Input, Logic, Link and Viz Bricks, and a Viz Brick in a new panel, with their icons and hints, from the keyboard, as a button's menu", async () => {
      await openPage();
      await click(button('Edit'));
      const plus = tour('dagboard-add-floating')!;
      expect(plus.tagName).toBe('BUTTON');
      expect(plus.getAttribute('aria-label')).toBe(
        'Add an Input, Logic, Link or Viz Brick'
      );
      expect(plus.getAttribute('aria-haspopup')).toBe('menu');
      expect(plus.getAttribute('aria-expanded')).toBe('false');

      // Enter or Space on the focused button clicks it
      act(() => plus.focus());
      await click(plus);
      await waitForPage(() =>
        expect(plus.getAttribute('aria-expanded')).toBe('true')
      );
      const menu = tour('dagboard-add-menu')!;
      const items = [...menu.querySelectorAll("[role='menuitem']")];
      expect(
        items.map((item) =>
          [...item.querySelectorAll('p')].map((p) => p.textContent)
        )
      ).toEqual([
        ['Input Brick', 'A text, a number, dates or a file to compute with'],
        [
          'Logic Brick',
          "Python that computes, yours or a library's",
          "Pick it to compute from other bricks' outputs, such as a model or a statistic.",
        ],
        [
          'Link Brick',
          'Reads from or writes to an API, a file or a database',
          'Pick it to bring data in from outside, or send it out, such as from an API or to a file.',
        ],
        ['Viz Brick', 'A chart, a table or a text that shows results'],
        [
          'Viz Brick in a new panel',
          'A chart, a table or a text, in a panel at the end of the tab',
        ],
      ]);
      expect(items.map((item) => item.getAttribute('data-tour'))).toEqual([
        'dagboard-add-input',
        'dagboard-add-logic',
        'dagboard-add-link',
        'dagboard-add-viz',
        'dagboard-add-viz-new-panel',
      ]);
      // each with its kind's icon
      expect(ADD_ITEMS.map(({ icon }) => icon)).toEqual([
        DAGBOARD_INPUT_ICON,
        DAGBOARD_FUNCTION_ICON,
        LINK_BRICK_ICON,
        DAGBOARD_VIZ_ICON,
      ]);
      // the arrows move between them, and Escape closes the menu, back on the +
      await waitForPage(() =>
        expect(menu.contains(document.activeElement)).toBe(true)
      );
      act(() => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      await waitForPage(() =>
        expect(plus.getAttribute('aria-expanded')).toBe('false')
      );
    });


    it("the + menu's Learn more opens the docs' page on bricks in a tab of its own, where the app has the docs' pages", async () => {
      const learnMore = () => tour('dagboard-add-learn-more');
      const openMenu = async () => {
        await click(tour('dagboard-add-floating')!);
        await waitForPage(() =>
          expect(tour('dagboard-add-menu')).not.toBeNull()
        );
      };
      const page = { path: 'bricks', title: 'Logic Bricks', description: '' };
      await openPage({
        slots: {
          dagboardToolbar: true,
          docs: {
            home: { path: '', title: 'Docs', description: '' },
            pages: [page],
            loadHeadings: async () => ({}),
          },
          sitePages: {
            docs: (at) => `/site/docs/${at ?? ''}`,
            legal: (at) => `/site/${at}`,
          },
        },
      });
      await click(button('Edit'));
      await openMenu();
      const link = learnMore()!;
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('role')).toBe('menuitem');
      expect(link.textContent).toBe('Learn more about Logic and Link Bricks');
      expect(link.getAttribute('href')).toBe('/site/docs/bricks');
      expect(link.getAttribute('target')).toBe('_blank');
      // last, after the bricks
      const items = [
        ...tour('dagboard-add-menu')!.querySelectorAll("[role='menuitem']"),
      ];
      expect(items.at(-1)).toBe(link);
      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
      act(() => root.unmount());

      // with no docs' pages, as in studio, none
      renewRoot();
      await openPage();
      await click(button('Edit'));
      await openMenu();
      expect(learnMore()).toBeNull();
    });
    // Two tests, each with fewer additions than one test of them all would make
    it("has one + in edit mode, at the canvas's corner, which adds an input with the inputs, and a chart in the tab's first panel with no panel pressed", async () => {
      await openPage();
      await click(button('Edit'));
      const plus = tour('dagboard-add-floating')!;
      expect(
        document.querySelectorAll(`[aria-label='${addLabel()}']`)
      ).toHaveLength(1);
      const before = { inputs: inputs(), charts: charts(), panels: panels() };
      const first = chartsIn(0);

      await add(plus, 'input');
      expect(inputs()).toBe(before.inputs + 1);
      expect(isDirty()).toBe(true);

      // no panel pressed: the tab's first
      await add(plus, 'viz');
      expect(charts()).toBe(before.charts + 1);
      expect(panels()).toBe(before.panels);
      expect(chartsIn(0)).toBe(first + 1);
    });

    it("has one + in edit mode, which adds a chart in a new panel at the end of the tab, and in the panel pressed last", async () => {
      await openPage();
      await click(button('Edit'));
      const plus = tour('dagboard-add-floating')!;
      const before = { charts: charts(), panels: panels() };
      const first = chartsIn(0);

      // a new panel at the end of the tab, still with one +
      await add(plus, 'viz-new-panel');
      expect(charts()).toBe(before.charts + 1);
      expect(panels()).toBe(before.panels + 1);
      expect(chartsIn(before.panels)).toBe(1);
      expect(
        document.querySelectorAll(`[aria-label='${addLabel()}']`)
      ).toHaveLength(1);

      // the panel pressed last
      pressIn(before.panels);
      await add(plus, 'viz');
      expect(chartsIn(before.panels)).toBe(2);
      pressIn(0);
      await add(plus, 'viz');
      expect(chartsIn(0)).toBe(first + 1);
      expect(panels()).toBe(before.panels + 1);
    });

    it('forgets the pressed panel when Edit turns off: a chart goes in the first panel again', async () => {
      await openPage();
      await click(button('Edit'));
      const plus = () => tour('dagboard-add-floating')!;
      await add(plus(), 'viz-new-panel');
      const last = panels() - 1;
      pressIn(last);

      act(() => useLayoutStore.getState().setDashboardEditMode(undefined));
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      const first = chartsIn(0);
      const inLast = chartsIn(last);
      await add(plus(), 'viz');
      expect(chartsIn(0)).toBe(first + 1);
      expect(chartsIn(last)).toBe(inLast);
    });

    it("adds a Logic Brick from the canvas's +, which has no place on the canvas and shows on the graph", async () => {
      await openPage({ functionCatalog: CATALOG });
      await click(button('Edit'));
      const before = { inputs: inputs(), charts: charts() };

      await add(tour('dagboard-add-floating')!, 'logic');
      expect({ inputs: inputs(), charts: charts() }).toEqual(before);
      expect(isDirty()).toBe(true);
      await showView('Split');
      await waitForPage(() =>
        expect(
          [...graph()!.querySelectorAll("[data-tour='graph-node']")].some(
            (node) => node.textContent?.includes('lower')
          )
        ).toBe(true)
      );
    });

    // A brick's metadata, a Link Brick's when `link`
    const brick = (doc: string, link = false) => ({
      doc,
      ...(link && { kind: 'link' }),
      inputs: [],
      outputs: [{ name: '', dataType: { scalar: 'STRING' } }],
    });
    const catalogOf = (items: Record<string, ReturnType<typeof brick>>) =>
      ({ list: async () => ({ items }) }) as FakePorts['functionCatalog'];
    // Opens the + menu's kind, whose picker shows once the catalog is in
    const openPicker = async (kind: 'logic' | 'link') => {
      await click(tour('dagboard-add-floating')!);
      await waitForPage(() =>
        expect(tour(`dagboard-add-${kind}`)).not.toBeNull()
      );
      await click(tour(`dagboard-add-${kind}`)!);
      await waitForPage(() => expect(modal()).not.toBeNull());
      await waitForPage(() =>
        expect(
          modal()!.querySelector("input[placeholder$=' ID']") ??
            tour('link-bricks-none')
        ).not.toBeNull()
      );
    };
    const closePicker = async () => {
      act(() => modals.closeAll());
      await waitForPage(() => expect(modal()).toBeNull());
    };
    const modalButton = (name: string) =>
      [...modal()!.querySelectorAll('button')].find(
        (b) => b.textContent === name
      );

    it('replaces a Logic Brick from its right-click menu on the graph, mapping its input onto the new one, and Discard puts it back', async () => {
      const upper = (input: string) => ({
        doc: 'Upper case',
        inputs: [{ name: input, spec: { dataType: { scalar: 'STRING' } } }],
        outputs: [{ name: '', dataType: { scalar: 'STRING' } }],
      });
      await openPage({
        functionCatalog: {
          list: async () => ({
            items: {
              'test.shared/examples/upper': upper('text'),
              'test.shared/examples/v02.upper': upper('value'),
            },
          }),
        } as FakePorts['functionCatalog'],
      });
      await click(button('Edit'));
      await showView('Split');
      // the graph's node of `upper`, whose module shows below its name, as v02's does
      const node = (v02: boolean) =>
        [...graph()!.querySelectorAll("[data-tour='graph-node']")].find(
          (n) =>
            n.getAttribute('aria-label')?.startsWith('upper,') &&
            n.textContent!.includes('v02') === v02
        );
      await waitForPage(() => expect(node(false)).toBeDefined());

      act(() => {
        node(false)!.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
      });
      const item = () =>
        [...document.querySelectorAll<HTMLElement>('button')].find((b) =>
          b.textContent?.includes('Replace brick…')
        );
      await waitForPage(() => expect(item()).toBeDefined());
      await click(item()!);
      await waitForPage(() =>
        expect(modal()?.querySelector("input[placeholder='Pick a brick']")).not.toBeNull()
      );
      await click(modal()!.querySelector("input[placeholder='Pick a brick']")!);
      const v02 = () =>
        [...document.querySelectorAll<HTMLElement>("[role='option']")].find(
          (o) => o.textContent?.includes('v02.upper')
        );
      await waitForPage(() => expect(v02()).toBeDefined());
      expect(v02()!.textContent).toContain('2 of 2 slots map');
      await click(v02()!);
      const row = modal()!.querySelector(
        "[data-testid='replace-row-inputs-text']"
      )!;
      expect(row.querySelector('input')!.value).toContain('value');
      expect(row.textContent).toContain('Keeps its wire from');

      const replace = [...modal()!.querySelectorAll('button')].find(
        (b) => b.textContent === 'Replace'
      )!;
      await click(replace);
      await waitForPage(() => expect(modal()).toBeNull());
      await waitForPage(() => expect(node(true)).toBeDefined());
      expect(isDirty()).toBe(true);

      await click(
        toolbar()!.querySelector("[data-tour='dagboard-unsaved-discard']")!
      );
      await waitForPage(() => expect(node(false)).toBeDefined());
      expect(node(true)).toBeUndefined();
    });

    it("Logic Brick's picker lists only Logic Bricks, and Link Brick's only Link Bricks, which it adds as Logic Brick does", async () => {
      await openPage({
        functionCatalog: catalogOf({
          'mine/fx_rates': brick('FX rates', true),
          'mine/double': brick('Doubles'),
          'test.shared/examples/lower': brick('Lower case'),
        }),
      });
      await click(button('Edit'));

      await openPicker('logic');
      await click(
        modal()!.querySelector("input[placeholder='Logic Brick ID']")!
      );
      await waitForPage(() => expect(options().length).toBeGreaterThan(0));
      expect(options().some((o) => o.includes('fx_rates'))).toBe(false);
      expect(options().some((o) => o.includes('double'))).toBe(true);
      expect(options().some((o) => o.includes('lower'))).toBe(true);
      await closePicker();

      await openPicker('link');
      expect(modal()!.textContent).toContain('Select Link Brick');
      await click(modal()!.querySelector("input[placeholder='Link Brick ID']")!);
      await waitForPage(() => expect(options().length).toBeGreaterThan(0));
      expect(options()).toHaveLength(2);
      expect(options()[0]).toContain('Make a Link Brick');
      expect(options()[1]).toContain('fx_rates');
      await closePicker();

      await add(tour('dagboard-add-floating')!, 'link', 'fx_rates');
      expect(isDirty()).toBe(true);
      await showView('Split');
      await waitForPage(() =>
        expect(
          [...graph()!.querySelectorAll("[data-tour='graph-node']")].some(
            (node) => node.textContent?.includes('fx_rates')
          )
        ).toBe(true)
      );
    });

    it("Link Brick's picker, with none of the workspace's own, offers to make one or browse the examples'", async () => {
      const makeLinkBrick = vi.fn();
      await openPage({
        slots: { dagboardToolbar: true, makeLinkBrick },
        functionCatalog: catalogOf({
          'test.shared/examples/feeds.fx': brick('FX feed', true),
          'test.shared/examples/lower': brick('Lower case'),
        }),
      });
      await click(button('Edit'));

      await openPicker('link');
      expect(tour('link-bricks-none')!.textContent).toContain(
        'You have no Link Bricks yet.'
      );
      expect(modalButton('Make a Link Brick')).toBeDefined();
      // Browse lists the examples' Link Bricks
      await click(modalButton("Browse the examples' Link Bricks")!);
      await waitForPage(() => expect(tour('link-bricks-none')).toBeNull());
      await click(modal()!.querySelector("input[placeholder='Link Brick ID']")!);
      await waitForPage(() =>
        expect(options().some((o) => o.includes('feeds.fx'))).toBe(true)
      );
      expect(options().some((o) => o.includes('lower'))).toBe(false);
      await closePicker();

      // Make is the edition's, which closes the picker, and keeps the focus it takes as it opens:
      // the picker doesn't give the focus back as it closes
      await openPicker('link');
      const make = document.createElement('button');
      makeLinkBrick.mockImplementation(() => {
        document.body.append(make);
        make.focus();
      });
      await click(modalButton('Make a Link Brick')!);
      expect(makeLinkBrick).toHaveBeenCalledOnce();
      await waitForPage(() => expect(modal()).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(document.activeElement).toBe(make);
      make.remove();
    });

    it("Link Brick's picker, in an edition with no Make of its own, makes one on a new brick's page from the Link Brick template", async () => {
      const { router } = await openPage({
        functionCatalog: catalogOf({
          'test.shared/examples/lower': brick('Lower case'),
        }),
      });
      await click(button('Edit'));

      await openPicker('link');
      // no examples' Link Bricks to browse
      expect(modalButton("Browse the examples' Link Bricks")).toBeUndefined();
      await click(modalButton('Make a Link Brick')!);
      await waitForPage(() =>
        expect(router.state.location.pathname).toBe(
          NO_ORGS.links.function(newFunctionPage(NO_ORGS))
        )
      );
      expect(useBrickDraft.getState().draft).toEqual({
        code: LINK_BRICK_TEMPLATE,
      });
      act(() => useBrickDraft.setState({ draft: undefined }));
    });

    it("Link Brick's picker, on a dagboard with unsaved changes, asks first, and leaves no template for the next new brick on Cancel", async () => {
      const { router } = await openPage({
        functionCatalog: catalogOf({
          'test.shared/examples/lower': brick('Lower case'),
        }),
      });
      await click(button('Edit'));
      await showView('Split');
      await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
      await connect(5, 3);
      await waitForPage(() => expect(isDirty()).toBe(true));
      const path = router.state.location.pathname;
      const leavingPrompt = () =>
        [...document.querySelectorAll<HTMLElement>('.mantine-Modal-content')].find(
          (it) => it.textContent?.includes('Leave and discard the unsaved changes?')
        );

      await openPicker('link');
      await click(modalButton('Make a Link Brick')!);
      await waitForPage(() => expect(leavingPrompt()).toBeDefined());
      expect(useBrickDraft.getState().draft).toBeUndefined();
      await click(
        [...leavingPrompt()!.querySelectorAll('button')].find(
          (it) => it.textContent === 'Cancel'
        )!
      );
      await waitForPage(() => expect(leavingPrompt()).toBeUndefined());
      expect(router.state.location.pathname).toBe(path);
      expect(isDirty()).toBe(true);
      expect(useBrickDraft.getState().draft).toBeUndefined();

      // Discard changes goes, with the template
      await openPicker('link');
      await click(modalButton('Make a Link Brick')!);
      await waitForPage(() => expect(leavingPrompt()).toBeDefined());
      await click(
        [...leavingPrompt()!.querySelectorAll('button')].find(
          (it) => it.textContent === 'Discard changes'
        )!
      );
      await waitForPage(() =>
        expect(router.state.location.pathname).toBe(
          NO_ORGS.links.function(newFunctionPage(NO_ORGS))
        )
      );
      expect(useBrickDraft.getState().draft).toEqual({
        code: LINK_BRICK_TEMPLATE,
      });
      act(() => useBrickDraft.setState({ draft: undefined }));
    });

    it('adds on the graph at the pointer, where a double-click on it opens the + menu', async () => {
      await openPage();
      await click(button('Edit'));
      await showView('Split');
      const pane = () =>
        graph()!.querySelector<HTMLElement>("[data-tour='graph-view-pane']")!;
      await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
      const stored = () =>
        JSON.parse(
          localStorage.getItem('local/mine/prices-additional-node-props') ?? '{}'
        ) as Record<number, { position: { x: number; y: number } }>;
      const nodes = Object.keys(stored()).length;

      act(() => {
        pane().dispatchEvent(
          new MouseEvent('dblclick', {
            clientX: 300,
            clientY: 120,
            bubbles: true,
          })
        );
      });
      await waitForPage(() => expect(tour('dagboard-add-menu')).not.toBeNull());
      // the graph's own coordinates, under its layer's transform, from its pane's corner
      const [, x, y, zoom] = pane()
        .querySelector<HTMLElement>(':scope > div')!
        .style.transform.match(
          /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(([\d.]+)\)/
        )!
        .map(Number);
      await click(tour('dagboard-add-input')!);
      await waitForPage(() =>
        expect(tour('input-widget-card-text-input')).not.toBeNull()
      );
      await click(tour('input-widget-card-text-input')!);
      await waitForPage(() =>
        expect(tour('node-editor-save-button')).not.toBeNull()
      );
      await click(tour('node-editor-save-button')!);
      await waitForPage(() =>
        expect(Object.keys(stored())).toHaveLength(nodes + 1)
      );
      const added = Math.max(...Object.keys(stored()).map(Number));
      expect(stored()[added]!.position).toEqual({
        x: (300 - x!) / zoom!,
        y: (120 - y!) / zoom!,
      });
      expect(isDirty()).toBe(true);
    });

    it("has one + in each view: at the dagboard's corner, alone or in the split, and at the expanded graph's, above its minimap once it shows", async () => {
      // The bricks' ƒx tab, at the page's right edge, which would cover the + on the expanded graph
      const fxTab = () => document.querySelector("[data-tour='dagboard-bricks-tab']");
      await openPage();
      await click(button('Edit'));
      expect(pluses()).toHaveLength(1);
      expect(floatsOn(pluses()[0]!)).toBe('dagboard');
      const corner = raised(pluses()[0]!);
      expect(corner).toBe(rem(24));
      expect(fxTab()).not.toBeNull();

      await showView('Split');
      await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
      expect(pluses()).toHaveLength(1);
      expect(floatsOn(pluses()[0]!)).toBe('dagboard');
      expect(raised(pluses()[0]!)).toBe(corner);
      expect(graphsOwnPlus()).toBeNull();
      expect(
        graph()!.querySelector("[aria-label='More graph controls']")
      ).not.toBeNull();
      expect(fxTab()).toBeNull();

      // Expanded, the graph has it, at its corner too, above the minimap there once it shows,
      // with no ƒx tab over it
      await showView('Graph');
      expect(pluses()).toHaveLength(1);
      expect(floatsOn(pluses()[0]!)).toBe('graph');
      expect(raised(pluses()[0]!)).toBe(corner);
      await click(graph()!.querySelector("[aria-label='Show the minimap']")!);
      expect(graph()!.querySelector("[data-tour='graph-view-minimap']")).not.toBeNull();
      expect(raised(pluses()[0]!)).toBe(rem(15 + 100 + 16));
      expect(graphsOwnPlus()).toBeNull();
      expect(fxTab()).toBeNull();

      // and back
      await showView('Split');
      expect(pluses()).toHaveLength(1);
      expect(floatsOn(pluses()[0]!)).toBe('dagboard');
      await showView('Dagboard');
      expect(pluses()).toHaveLength(1);
      expect(floatsOn(pluses()[0]!)).toBe('dagboard');
    });

    it("adds in the middle of the graph in view while the graph shows: a Logic Brick and an Input Brick from the split's +, the Input Brick with the inputs too, and a Viz Brick from the expanded graph's, in the first panel too", async () => {
      await openPage({ functionCatalog: CATALOG });
      await click(button('Edit'));
      await showView('Split');
      await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
      const before = { inputs: inputs(), charts: charts(), panels: panels() };
      // The graph's box at this place on the page: its pane, its view and the editor's box round it
      const pane = graph()!.querySelector<HTMLElement>(
        "[data-tour='graph-view-pane']"
      )!;
      for (const element of [
        pane,
        pane.parentElement!,
        pane.parentElement!.parentElement!,
      ]) {
        element.getBoundingClientRect = () =>
          ({
            x: 100,
            y: 50,
            left: 100,
            top: 50,
            width: 600,
            height: 300,
          }) as DOMRect;
      }
      // Its middle, 300 and 150 from its corner, in the graph's own coordinates
      const middle = () => {
        const [, x, y, zoom] = pane
          .querySelector<HTMLElement>(':scope > div')!
          .style.transform.match(
            /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(([\d.]+)\)/
          )!
          .map(Number);
        return { x: (300 - x!) / zoom!, y: (150 - y!) / zoom! };
      };
      const stored = () =>
        JSON.parse(
          localStorage.getItem('local/mine/prices-additional-node-props') ?? '{}'
        ) as Record<number, { position: { x: number; y: number } }>;
      // Adds with the page's +, and where the new node went
      const addedAt = async (kind: 'input' | 'logic' | 'viz') => {
        const nodes = Object.keys(stored()).length;
        await add(pluses()[0]!, kind);
        await waitForPage(() =>
          expect(Object.keys(stored())).toHaveLength(nodes + 1)
        );
        return stored()[Math.max(...Object.keys(stored()).map(Number))]!
          .position;
      };

      expect(await addedAt('logic')).toEqual(middle());
      expect(await addedAt('input')).toEqual(middle());
      expect(inputs()).toBe(before.inputs + 1);

      await showView('Graph');
      expect(await addedAt('viz')).toEqual(middle());
      expect(charts()).toBe(before.charts + 1);
      expect(panels()).toBe(before.panels);
      expect(isDirty()).toBe(true);
    });

    it("shows the unsaved changes once a widget's settings change", async () => {
      await openPage();
      await click(button('Edit'));
      expect(isDirty()).toBe(false);
      await click(
        document.querySelector("[data-tour='widget-edit']")!
      );
      const label = () =>
        modal()?.querySelector<HTMLInputElement>("input[placeholder='Label']");
      await waitForPage(() => expect(label()).not.toBeNull());
      act(() => {
        const input = label()!;
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!.call(input, 'Shouting');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click(tour('node-editor-save-button')!);
      await waitForPage(() => expect(modal()).toBeNull());
      expect(isDirty()).toBe(true);
      expect(container.textContent).toContain('Shouting');
    });

    it("has Reset dagboard and Delete dagboard in the toolbar's ⋯, where the footer had them", async () => {
      act(() => useLayoutStore.setState({ header: false }));
      try {
        await openPage();
        const item = (label: string) =>
          [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find(
            (i) => i.textContent?.includes(label)
          );
        const openMenu = async () => {
          await click(tour('dagboard-toolbar-more')!);
          await waitForPage(() =>
            expect(item('Delete dagboard')).toBeDefined()
          );
        };

        // nothing to reset yet
        await openMenu();
        expect(item('Reset dagboard')!.hasAttribute('data-disabled')).toBe(
          true
        );
        await click(item('Delete dagboard')!);
        await waitForPage(() =>
          expect(modal()?.textContent).toContain(
            'This will delete the dagboard "prices".'
          )
        );
        act(() => modals.closeAll());
        await waitForPage(() => expect(modal()).toBeNull());

        // a change: Reset puts the dagboard back as it was saved, once agreed
        await click(button('Edit'));
        await showView('Split');
        await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
        await connect(5, 3);
        expect(isDirty()).toBe(true);
        await openMenu();
        await click(item('Reset dagboard')!);
        await waitForPage(() =>
          expect(modal()?.textContent).toContain('last saved state')
        );
        await click(
          [...modal()!.querySelectorAll('button')].find(
            (b) => b.textContent === 'Reset'
          )!
        );
        await waitForPage(() => expect(isDirty()).toBe(false));
      } finally {
        act(() => useLayoutStore.setState({ header: true }));
      }
    });

    it("Delete dagboard stops keeping its results with it, so a dagboard saved later under its name doesn't keep them unasked", async () => {
      act(() => useLayoutStore.setState({ header: false }));
      try {
        const del = vi.fn(async () => undefined);
        const { saveUserSettings } = await openPage({
          dagboardRepository: { delete: del },
          userSettings: {
            siteAppearance: {
              styles: { committedResults: ['prices', 'rates'] },
            },
          },
        });
        const item = (label: string) =>
          [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find(
            (i) => i.textContent?.includes(label)
          );
        await click(tour('dagboard-toolbar-more')!);
        await waitForPage(() => expect(item('Delete dagboard')).toBeDefined());
        await click(item('Delete dagboard')!);
        await waitForPage(() =>
          expect(modal()?.querySelector('form')).toBeTruthy()
        );

        // Types the word and confirms, as the user does
        const input = modal()!.querySelector<HTMLInputElement>('input')!;
        const setValue = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!;
        await act(async () => {
          setValue.call(input, 'Delete');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
          modal()!
            .querySelector('form')!
            .dispatchEvent(
              new Event('submit', { bubbles: true, cancelable: true })
            );
        });

        await waitForPage(() => expect(del).toHaveBeenCalledTimes(1));
        await waitForPage(() =>
          expect(saveUserSettings).toHaveBeenLastCalledWith(
            'local',
            'mine',
            expect.objectContaining({
              siteAppearance: expect.objectContaining({
                styles: expect.objectContaining({
                  committedResults: ['rates'],
                }),
              }),
            })
          )
        );
      } finally {
        act(() => useLayoutStore.setState({ header: true }));
      }
    });

    describe('in studio, which has no toolbar', () => {
      const strip = () => tour('dagboard-edit-strip');
      const stripButton = (label: 'Edit' | 'Graph') =>
        strip()!.querySelector<HTMLButtonElement>(
          `[data-tour='dagboard-toolbar-${label.toLowerCase()}']`
        )!;
      const stripUnsaved = () =>
        strip()?.querySelector("[data-tour='dagboard-unsaved']") ?? null;

      it('shows Edit, Graph and the unsaved changes above the dagboard while editing, and the changes as they will be saved once Edit is off', async () => {
        const { calls } = await openPage({ slots: {} });
        expect(strip()).toBeNull();

        act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
        expect(strip()).not.toBeNull();
        expect(stripButton('Edit').getAttribute('aria-pressed')).toBe('true');
        // With their labels on a wide screen, as the toolbar's
        expect(stripButton('Edit').textContent).toBe('Edit');
        expect(stripButton('Graph').textContent).toBe('Graph');
        expect(stripUnsaved()).toBeNull();

        // Graph takes the dagboard's place, as studio's editor, its placeholder there first
        act(() => stripButton('Graph').click());
        expect(stripButton('Graph').getAttribute('aria-pressed')).toBe('true');
        expect(stripButton('Graph').getAttribute('aria-busy')).toBe('true');
        expect(
          tour('dagboard-graph-skeleton')!.closest(
            "[data-tour='dagboard-pane']"
          )
        ).not.toBeNull();
        await act(() => switched());
        expect(tour('dagboard-graph-skeleton')).toBeNull();
        expect(editMode()).toBe('graph');
        expect(document.getElementById('dashboard-root')).toBeNull();
        await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
        await connect(5, 3);
        expect(stripUnsaved()).not.toBeNull();

        // Edit off shows the dagboard with its changes, under the strip, which keeps them
        await click(stripButton('Edit'));
        expect(editMode()).toBeUndefined();
        expect(document.getElementById('dashboard-root')).not.toBeNull();
        await waitForPage(() => expect(calls).toHaveLength(2));
        act(() => calls[1]!.end());
        expect(stripUnsaved()).not.toBeNull();
        expect(stripButton('Graph')).toBeNull();

        // and Discard, with one change, puts it back, with the strip gone
        await click(
          stripUnsaved()!.querySelector(
            "[data-tour='dagboard-unsaved-discard']"
          )!
        );
        await waitForPage(() => expect(strip()).toBeNull());
      });

      it("has the page's one + on the graph in the dagboard's place, above its minimap once it shows", async () => {
        await openPage({ slots: {} });
        act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
        expect(pluses()).toHaveLength(1);
        expect(floatsOn(pluses()[0]!)).toBe('dagboard');

        await click(stripButton('Graph'));
        await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
        expect(pluses()).toHaveLength(1);
        expect(floatsOn(pluses()[0]!)).toBe('graph');
        expect(raised(pluses()[0]!)).toBe(rem(24));
        await click(graph()!.querySelector("[aria-label='Show the minimap']")!);
        expect(graph()!.querySelector("[data-tour='graph-view-minimap']")).not.toBeNull();
        expect(raised(pluses()[0]!)).toBe(rem(15 + 100 + 16));
        expect(graphsOwnPlus()).toBeNull();
      });
    });
  });

  describe('the ƒx tab, with Graph off, of the Logic and Link Bricks', () => {
    afterEach(() => {
      act(() => {
        useLayoutStore.getState().setDashboardEditMode(undefined);
        useLayoutStore.getState().setDashboardGraphShown(false);
      });
    });

    // Collapsed, the ƒx icon, which expands the card
    const fxTab = () =>
      document.querySelector<HTMLElement>("[data-tour='dagboard-bricks-tab']");
    const card = () => fxTab()?.closest('.mantine-Card-root') ?? null;
    // Expanded, its title, beside Close, at the card's top
    const title = () =>
      document.querySelector("[aria-label='Close']")!.parentElement!
        .textContent;
    const group = (kind: 'logic' | 'link') =>
      document.querySelector<HTMLElement>(
        `[data-tour='dagboard-bricks-${kind}']`
      );
    // The widgets editable in place
    const editableInPlace = () =>
      document.querySelector("[data-tour='widget-edit']") !== null;
    // settings-and-layouts with a Link Brick beside its Logic Brick, which the catalogue says
    const withLinkBrick = (() => {
      const dagboard = structuredClone(
        settingsAndLayouts
      ) as unknown as DagboardJson;
      const link = structuredClone(dagboard.dag!.nodes!['2']!);
      link.function!.functionId = 'test.shared/examples/fx_rates';
      dagboard.dag!.nodes!['7'] = link;
      return dagboard;
    })();
    const KINDS_CATALOG = {
      list: async () => ({
        items: {
          'test.shared/examples/upper': { doc: 'Upper case' },
          'test.shared/examples/fx_rates': { doc: 'FX rates', kind: 'link' },
        },
      }),
    } as FakePorts['functionCatalog'];

    it("stays over the widgets' numbers, actions and resize handles, which stack inside the dagboard's own stacking context", async () => {
      await openPage();
      await click(button('Edit'));
      const dagboard = document.getElementById('dashboard-root')!;
      expect(dagboard.style.isolation).toBe('isolate');
      // The tab is outside the dagboard, so nothing in it stacks over the tab
      expect(dagboard.contains(fxTab())).toBe(false);
      expect(
        dagboard.querySelector('.mantine-Indicator-indicator')
      ).not.toBeNull();
    });

    it('shows only in edit mode with Graph off, not with the graph above the widgets, which stay editable in place', async () => {
      await openPage();
      expect(fxTab()).toBeNull();

      await click(button('Edit'));
      expect(editMode()).toBe('layout');
      expect(fxTab()).not.toBeNull();

      await click(button('Graph'));
      expect(editMode()).toBe('graph');
      expect(shownView()).toBe('split');
      expect(fxTab()).toBeNull();
      expect(editableInPlace()).toBe(true);

      // nor in the expanded graph
      await waitForPage(() => expect(expandButton()).not.toBeNull());
      await click(expandButton()!);
      expect(fxTab()).toBeNull();

      await click(button('Graph'));
      expect(editMode()).toBe('layout');
      expect(fxTab()).not.toBeNull();

      await click(button('Edit'));
      expect(fxTab()).toBeNull();
    });

    it('in studio, shows with the layout, and not with the graph in its place', async () => {
      await openPage({ slots: {} });
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(fxTab()).not.toBeNull();
      act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
      expect(fxTab()).toBeNull();
      act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
      expect(fxTab()).not.toBeNull();
    });

    it("lists the Logic Bricks, then the Link Bricks, under their kinds' names, each with its kind's icon, counts both and filters across both", async () => {
      await openPage({
        dagboard: withLinkBrick,
        functionCatalog: KINDS_CATALOG,
      });
      await click(button('Edit'));
      // collapsed, Bricks and a count of both kinds
      expect(card()!.textContent).toBe('Bricks2');

      await click(fxTab()!);
      await waitForPage(() => expect(group('link')).not.toBeNull());
      expect(group('logic')!.textContent).toContain('Logic Bricks');
      expect(group('logic')!.textContent).toContain('examples/upper');
      expect(group('link')!.textContent).toContain('Link Bricks');
      expect(group('link')!.textContent).toContain('examples/fx_rates');
      expect(
        group('logic')!.compareDocumentPosition(group('link')!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        group('logic')!.querySelector(`[data-icon='${DAGBOARD_FUNCTION_ICON}']`)
      ).not.toBeNull();
      expect(
        group('link')!.querySelector(`[data-icon='${LINK_BRICK_ICON}']`)
      ).not.toBeNull();
      // its title, beside Close, with the groups' names saying the kinds
      expect(title()).toBe('Bricks');

      // the filter, across both
      const filter = document.querySelector<HTMLInputElement>(
        "input[placeholder='Filter']"
      )!;
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!.call(filter, 'fx');
        filter.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(group('logic')).toBeNull();
      expect(group('link')!.textContent).toContain('examples/fx_rates');

      // Add offers both kinds, each opening its picker, as the + menu does
      await click(
        document.querySelector("[data-tour='new-function-widget-button']")!
      );
      await waitForPage(() =>
        expect(
          document.querySelector("[data-tour='new-function-widget-menu']")
            ?.textContent
        ).toBe('Logic BrickLink Brick')
      );
      await click(
        document.querySelector("[data-tour='new-function-widget-link']")!
      );
      await waitForPage(() =>
        expect(
          document.querySelector('.mantine-Modal-content')?.textContent
        ).toContain('Select Link Brick')
      );
      act(() => modals.closeAll());
    });

    it("is labelled Bricks with a tooltip, and once expanded, has its title and a line on what it lists at its top", async () => {
      await openPage();
      await click(button('Edit'));
      const tab = fxTab()!;
      expect(tab.tagName).toBe('BUTTON');
      expect(tab.textContent).toBe('Bricks1');
      // the pointer over it, which its tooltip watches for as mouseenter
      act(() => {
        tab.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      });
      await waitForPage(() =>
        expect(document.querySelector("[role='tooltip']")?.textContent).toBe(
          'Show the Logic and Link Bricks that compute this dagboard'
        )
      );

      await click(tab);
      const about = document.querySelector<HTMLElement>(
        "[data-tour='dagboard-bricks-about']"
      )!;
      expect(about.textContent).toBe(
        "The functions, Logic and Link Bricks, that compute this dagboard's results. Click one to open it."
      );
      // the title and Close, then the line, then the filter and the list
      const header = document.querySelector("[aria-label='Close']")!
        .parentElement!;
      const filter = document.querySelector("input[placeholder='Filter']")!;
      const follows = (a: Node, b: Node) =>
        (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect(header.textContent).toBe('Logic Bricks');
      expect(follows(header, about)).toBe(true);
      expect(follows(about, filter)).toBe(true);
      expect(follows(filter, group('logic')!)).toBe(true);
    });

    it('titles the card by the one kind it lists, with no groups', async () => {
      await openPage();
      await click(button('Edit'));
      await click(fxTab()!);
      expect(title()).toBe('Logic Bricks');
      expect(group('logic')!.textContent).not.toContain('Logic Bricks');
      expect(group('link')).toBeNull();
    });

    it("stacks under an open brick editor's overlay, which dims it with the page, and over the dagboard's widgets", async () => {
      // An element's own z-index, or the one Mantine gives it by its CSS variable
      const zIndexOf = (el: HTMLElement) =>
        Number(
          el.style.zIndex ||
            el.style.getPropertyValue('--overlay-z-index') ||
            el.style.getPropertyValue('--modal-z-index')
        );
      // The tab's fixed frame, which stacks it on the page
      const frame = () => {
        let el: HTMLElement | null = fxTab();
        while (el && getComputedStyle(el).position !== 'fixed') {
          el = el.parentElement;
        }
        return el!;
      };
      await openPage();
      await click(button('Edit'));
      const tabZ = zIndexOf(frame());
      // over the widgets, which each stack inside their grid item
      expect(tabZ).toBeGreaterThan(0);

      await click(fxTab()!);
      await click(group('logic')!.querySelector('button')!);
      await waitForPage(() =>
        expect(document.querySelector('.mantine-Modal-overlay')).not.toBeNull()
      );
      const overlay = document.querySelector<HTMLElement>(
        '.mantine-Modal-overlay'
      )!;
      expect(tabZ).toBeLessThan(zIndexOf(overlay));
      act(() => modals.closeAll());
    });
  });
});
