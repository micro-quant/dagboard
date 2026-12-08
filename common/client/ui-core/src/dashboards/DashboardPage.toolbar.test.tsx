// @vitest-environment jsdom
// The dagboard page's toolbar: its own tests, a press of Edit or Graph, no
// unsaved changes without a change, and Share.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  button,
  click,
  connect,
  container,
  dialog,
  dialogPart,
  editMode,
  graph,
  graphOff,
  graphShown,
  handle,
  isDirty,
  openPage,
  openPdf,
  phoneScreen,
  pickPaper,
  pressed,
  renderPage,
  renewRoot,
  root,
  shareDialog,
  shownView,
  showView,
  switched,
  tab,
  toolbar,
  unsaved,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act } from 'react';
import { modals } from '@mantine/modals';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import { useViewSwitch } from './toolbar/view-switch.ts';

// html2pdf, which the report's PDF as an image draws with, and the jsPDF document it gives
const html2pdf = vi.hoisted(() => {
  const pdf = {
    internal: {
      getNumberOfPages: () => 2,
      pageSize: { getWidth: () => 11, getHeight: () => 8.5 },
    },
    setPage: () => {},
    setFontSize: () => {},
    setTextColor: () => {},
    text: () => {},
    save: (_name?: string) => {},
  };
  const worker = {
    from: () => worker,
    set: () => worker,
    toContainer: async () => {},
    toCanvas: async () => {},
    toImg: async () => {},
    toPdf: () => ({ get: async () => pdf }),
  };
  return { pdf, worker };
});
vi.mock('html2pdf.js/src/index.js', () => ({
  default: () => html2pdf.worker,
}));

describe('the toolbar', () => {
  afterEach(graphOff);

  it("shows where the shell asks for it, with the way home and the dagboard's name", async () => {
    await openPage();

    const home = toolbar()!.querySelector<HTMLAnchorElement>(
      "[data-tour='dagboard-toolbar-home']"
    )!;
    expect(home.textContent).toBe('Your dagboards');
    expect(home.getAttribute('href')).toBe('/');
    expect(toolbar()!.textContent).toContain('prices');
    // Edit and Graph with their labels, Share, Full screen and ⋯ with their icons only
    expect(
      [...toolbar()!.querySelectorAll('button')].map(
        (b) => b.textContent || b.getAttribute('aria-label')
      )
    ).toEqual([
      'Add to favorites',
      'Edit',
      'Graph',
      'Share',
      'Full screen',
      'More',
    ]);
    // A dagboard isn't exported as a file
    expect(toolbar()!.textContent).not.toContain('Export');
  });

  it("puts the way home and the name in a breadcrumb that a screen reader reads as a navigation list ending at the current page, without the separator", async () => {
    await openPage();

    const nav = toolbar()!.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Breadcrumb');
    const items = [...nav.querySelectorAll(':scope > ol > li')];
    expect(items.map((item) => item.querySelector('a, p')?.textContent)).toEqual([
      'Your dagboards',
      'prices',
    ]);
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, 'page']);
    const separators = nav.querySelectorAll('[aria-hidden="true"]');
    expect([...separators].map((s) => s.textContent)).toEqual(['/']);

    // The name's field takes the name's place while Edit is on, still the current page
    await click(button('Edit'));
    const current = toolbar()!.querySelector('nav li[aria-current="page"]')!;
    expect(current.querySelector('input')!.getAttribute('aria-label')).toBe('Dagboard name');
  });

  it("has the dagboard's star beside its name, whose tooltip says what it does, and which adds it to the user settings' favorites", async () => {
    const { saveUserSettings } = await openPage();
    const star = () => button('star');
    expect(star().previousElementSibling?.textContent).toContain('prices');
    expect(star().getAttribute('aria-label')).toBe('Add to favorites');
    // Its name says what a click does, so it reports no pressed state too, which a screen reader
    // would read as "Remove from favorites, pressed"
    expect(star().hasAttribute('aria-pressed')).toBe(false);
    const tooltip = () =>
      document.querySelector<HTMLElement>('[role="tooltip"]')?.textContent;
    act(() => {
      star().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      star().dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    });
    await waitForPage(() => expect(tooltip()).toBe('Add to favorites'));

    await click(star());
    await waitForPage(() =>
      expect(saveUserSettings).toHaveBeenLastCalledWith(
        'local',
        'mine',
        expect.objectContaining({
          favourites: ['dashboard:local.mine.prices'],
        })
      )
    );
    // The app's tests have it a favorite after, and Remove from favorites, which this page's own
    // query client, apart from the saver's, doesn't show
  });

  it('shows Edit and Graph with their icons and labels on a wide screen, Share, Full screen and ⋯ with their icons only, each named for a screen reader, reached by Tab, with its label as its tooltip', async () => {
    await openPage();
    const buttons = [...toolbar()!.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Add to favorites',
      'Edit',
      'Graph',
      'Share',
      'Full screen',
      'More',
    ]);
    expect(buttons.map((b) => b.textContent)).toEqual([
      '',
      'Edit',
      'Graph',
      '',
      '',
      '',
    ]);
    for (const b of buttons) {
      expect(b.tabIndex).toBe(0);
      expect(b.disabled).toBe(false);
      // Tab moves on from it, which the dagboard's own Tab, to its next tab, leaves alone
      const tab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      act(() => b.dispatchEvent(tab));
      expect(tab.defaultPrevented).toBe(false);
    }

    const tooltip = () =>
      document.querySelector<HTMLElement>('[role="tooltip"]')?.textContent;
    act(() => {
      button('Share').dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true })
      );
      button('Share').dispatchEvent(
        new MouseEvent('mouseenter', { bubbles: false })
      );
    });
    await waitForPage(() => expect(tooltip()).toBe('Share'));
  });

  it('on a phone, where the dagboard is only read, has no toolbar: no Edit, Graph, Share or ⋯', async () => {
    phoneScreen();
    await openPage();
    expect(toolbar()).toBeNull();
    for (const tour of ['edit', 'graph', 'share', 'more']) {
      expect(
        document.querySelector(`[data-tour='dagboard-toolbar-${tour}']`)
      ).toBeNull();
    }
  });

  it("on a phone, nothing turns edit mode on, and edit mode on from a wider window keeps Edit, to turn it off, after which it's gone", async () => {
    phoneScreen();
    await openPage();
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    expect(editMode()).toBeUndefined();
    act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
    expect(editMode()).toBeUndefined();

    // As when the window narrowed while editing: the toolbar is back, with Edit and Graph, and
    // no Share
    act(() => useLayoutStore.setState({ dashboardEditMode: 'layout' }));
    await waitForPage(() => expect(pressed('Edit')).toBe(true));
    expect(button('Graph')).not.toBeNull();
    expect(toolbar()!.querySelector("[aria-label='Share']")).toBeNull();
    // switches between the layout and the graph while it's on
    act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
    expect(editMode()).toBe('graph');
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    await click(button('Edit'));
    expect(editMode()).toBeUndefined();
    // and once it's off, the toolbar goes, with its Edit
    await waitForPage(() => expect(toolbar()).toBeNull());
  });

  it('puts Full screen in ⋯ too where the toolbar itself is under 600 px, as beside a docked panel, on a wide screen', async () => {
    // The toolbar measures 500 px wide
    vi.stubGlobal(
      'ResizeObserver',
      class {
        report: ResizeObserverCallback;
        constructor(report: ResizeObserverCallback) {
          this.report = report;
        }
        observe = (element: Element) => {
          if (element.getAttribute('data-tour') === 'dagboard-toolbar') {
            this.report(
              [{ contentRect: { width: 500 } } as ResizeObserverEntry],
              this as unknown as ResizeObserver
            );
          }
        };
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    await openPage();
    expect(
      [...toolbar()!.querySelectorAll('button')].map((b) =>
        b.getAttribute('aria-label')
      )
    ).toEqual(['Add to favorites', 'Edit', 'Graph', 'Share', 'More']);
  });

  it('makes the name editable while Edit is on: Enter, or Ctrl/⌘+S, opens Save with the name typed, and Escape puts it back', async () => {
    const name = () =>
      toolbar()!.querySelector<HTMLInputElement>(
        "input[data-tour='dagboard-toolbar-name']"
      );
    const type = (input: HTMLInputElement, value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const key = (
      input: HTMLInputElement,
      key: string,
      init: KeyboardEventInit = {}
    ) =>
      act(() => {
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, ...init })
        );
      });
    await openPage();
    expect(name()).toBeNull();

    await click(button('Edit'));
    expect(name()!.value).toBe('prices');
    expect(name()!.getAttribute('aria-label')).toBe('Dagboard name');
    // The Enter that confirms an input method's word is the input method's
    type(name()!, 'にほん');
    key(name()!, 'Enter', { isComposing: true });
    key(name()!, 'Enter', { keyCode: 229 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.querySelector('.mantine-Modal-title')).toBeNull();
    expect(name()!.value).toBe('にほん');

    type(name()!, 'prices 2025');
    key(name()!, 'Enter');
    await waitForPage(() =>
      expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
        'Save dagboard'
      )
    );
    expect(
      document.querySelector<HTMLInputElement>(
        "input[data-tour='save-dashboard-name-input']"
      )!.value
    ).toBe('prices 2025');
    act(() => modals.closeAll());
    await waitForPage(() =>
      expect(document.querySelector('.mantine-Modal-title')).toBeNull()
    );

    // Ctrl/⌘+S, which is Save, keeps the name typed too, and opens one dialog
    type(name()!, 'prices 2026');
    key(name()!, 's', { ctrlKey: true, cancelable: true });
    await waitForPage(() =>
      expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
        'Save dagboard'
      )
    );
    expect(document.querySelectorAll('.mantine-Modal-content')).toHaveLength(1);
    expect(
      document.querySelector<HTMLInputElement>(
        "input[data-tour='save-dashboard-name-input']"
      )!.value
    ).toBe('prices 2026');
    act(() => modals.closeAll());

    type(name()!, 'other');
    key(name()!, 'Escape');
    expect(name()!.value).toBe('prices');
    await click(button('Edit'));
    expect(name()).toBeNull();
    expect(toolbar()!.textContent).toContain('prices');
  });

  it("ends with the header's assistant, and no main menu, on a page whose navbar takes the header's place", async () => {
    act(() => useLayoutStore.setState({ header: false }));
    try {
      await openPage();
      const labels = () =>
        [...toolbar()!.querySelectorAll('button')].map(
          (b) => b.textContent || b.getAttribute('aria-label')
        );
      expect(labels()).toEqual([
        'Add to favorites',
        'Edit',
        'Graph',
        'Share',
        'Full screen',
        'More',
        'Open AI assistant',
      ]);
    } finally {
      act(() => useLayoutStore.setState({ header: true }));
    }
  });

  it("has ⋯, the dagboard's own menu, with Explain this dagboard, with the robot, only where the edition has an assistant, and Duplicate dagboard", async () => {
    const items = () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "[data-tour='dagboard-toolbar-more-menu'] [role='menuitem']"
        ),
      ].map((item) => item.dataset.tour);
    await openPage();
    await click(button('More'));
    await waitForPage(() =>
      expect(items()).toEqual([
        'dagboard-more-explain',
        'dagboard-more-settings',
        'dagboard-more-duplicate',
        'dagboard-more-reset',
        'dagboard-more-delete',
      ])
    );
    // With the assistant's robot, as each way to the assistant has
    expect(
      document
        .querySelector("[data-tour='dagboard-more-explain'] [data-icon]")
        ?.getAttribute('data-icon')
    ).toBe('assistant');
    await click(
      document.querySelector("[data-tour='dagboard-more-duplicate']")!
    );
    await waitForPage(() =>
      expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
        'Duplicate dagboard'
      )
    );
    expect(
      document.querySelector<HTMLInputElement>(
        "input[data-tour='save-dashboard-name-input']"
      )!.value
    ).toBe('prices copy');
    act(() => modals.closeAll());

    act(() => root.unmount());
    renewRoot();
    await openPage({ slots: { dagboardToolbar: true, assistant: false } });
    await click(button('More'));
    await waitForPage(() =>
      expect(items()).toEqual([
        'dagboard-more-settings',
        'dagboard-more-duplicate',
        'dagboard-more-reset',
        'dagboard-more-delete',
      ])
    );
  });

  it("doesn't show without the shell's slot, as in studio, nor on a page that only shows the dagboard", async () => {
    await openPage({ slots: {} });
    expect(toolbar()).toBeNull();

    act(() => root.unmount());
    renewRoot();
    await openPage({ viewOnly: true });
    expect(toolbar()).toBeNull();
  });

  it("takes Ctrl/⌘+S on a page that only shows the dagboard, which saves nothing, and not the page as the browser would", async () => {
    await openPage({ viewOnly: true });
    const pressed = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(pressed);
    });
    expect(pressed.defaultPrevented).toBe(true);
    expect(document.querySelector('.mantine-Modal-title')).toBeNull();
    // On a layout whose letters aren't Latin too, where the key types ы
    const russian = new KeyboardEvent('keydown', {
      key: 'ы',
      code: 'KeyS',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(russian);
    });
    expect(russian.defaultPrevented).toBe(true);
  });

  it('Edit enters edit mode and leaves it, and Graph shows the read-only graph out of it and the editable one in it', async () => {
    await openPage();
    const dagboard = document.getElementById('dashboard-root')!;
    expect(pressed('Edit')).toBe(false);
    expect(pressed('Graph')).toBe(false);
    expect(graph()).toBeNull();

    // Edit alone: the dagboard editable in place, with nothing to save yet
    await click(button('Edit'));
    expect(editMode()).toBe('layout');
    expect(pressed('Edit')).toBe(true);
    expect(graph()).toBeNull();
    expect(isDirty()).toBe(false);

    // Graph with Edit on: the editor, above the same dagboard
    await showView('Split');
    expect(editMode()).toBe('graph');
    expect(pressed('Graph')).toBe(true);
    expect(graphShown()).toBe(true);
    expect(document.querySelector("[aria-label='Edit node']")).not.toBeNull();
    expect(document.getElementById('dashboard-root')).toBe(dagboard);

    // Edit off, with Graph on: the read-only graph
    await click(button('Edit'));
    expect(editMode()).toBeUndefined();
    expect(pressed('Edit')).toBe(false);
    expect(pressed('Graph')).toBe(true);
    expect(graph()).not.toBeNull();
    expect(document.querySelector("[aria-label='Edit node']")).toBeNull();

    // Graph off: the dagboard
    await showView('Dagboard');
    expect(pressed('Graph')).toBe(false);
    expect(graphShown()).toBe(false);
    expect(container.textContent).toContain('Upper case');

    // Graph on, then Edit: edit mode's Graph
    await showView('Split');
    await click(button('Edit'));
    expect(editMode()).toBe('graph');
    expect(document.querySelector("[aria-label='Edit node']")).not.toBeNull();

    // Graph off with Edit on leaves the dagboard editable, so Edit off shows the dagboard
    await showView('Dagboard');
    expect(editMode()).toBe('layout');
    expect(pressed('Graph')).toBe(false);
    expect(graphShown()).toBe(false);
    await click(button('Edit'));
    expect(editMode()).toBeUndefined();
    expect(graphShown()).toBe(false);
  });

  describe('a press of Edit or Graph, which paints before its switch', () => {
    // The press alone, before the frame that paints it
    const press = (element: Element) =>
      act(() => (element as HTMLElement).click());
    const busy = (label: string) =>
      button(label).getAttribute('aria-busy') === 'true';
    const skeleton = (of: 'graph' | 'edit') =>
      document.querySelector(`[data-tour='dagboard-${of}-skeleton']`);

    afterEach(() =>
      act(() => useLayoutStore.setState({ dashboardSplit: true }))
    );

    it("flips Edit at once, with its spinner and edit mode's placeholder over the dagboard, then makes the switch", async () => {
      await openPage();

      press(button('Edit'));
      expect(pressed('Edit')).toBe(true);
      expect(busy('Edit')).toBe(true);
      expect(busy('Graph')).toBe(false);
      expect(
        skeleton('edit')!.closest("[data-tour='dagboard-pane']")
      ).not.toBeNull();
      expect(skeleton('graph')).toBeNull();
      expect(editMode()).toBeUndefined();

      await act(() => switched());
      expect(editMode()).toBe('layout');
      expect(pressed('Edit')).toBe(true);
      expect(busy('Edit')).toBe(false);
      expect(skeleton('edit')).toBeNull();

      // Off, with no placeholder, since the dagboard is there already
      press(button('Edit'));
      expect(pressed('Edit')).toBe(false);
      expect(busy('Edit')).toBe(true);
      expect(skeleton('edit')).toBeNull();
      await act(() => switched());
      expect(editMode()).toBeUndefined();
      expect(busy('Edit')).toBe(false);
    });

    it("turns Graph on at once for the split, with its spinner and the graph's placeholder at the top, then shows the graph", async () => {
      await openPage();

      press(button('Graph'));
      expect(pressed('Graph')).toBe(true);
      expect(busy('Graph')).toBe(true);
      // the read-only graph's, compact, over the split's top half
      const placeholder = skeleton('graph')!;
      expect(placeholder.parentElement!.style.height).toBe('50%');
      expect(
        placeholder.closest("[data-tour='dagboard-split']")
      ).not.toBeNull();
      expect(graph()).toBeNull();

      await act(() => switched());
      expect(skeleton('graph')).toBeNull();
      expect(graphShown()).toBe(true);
      expect(pressed('Graph')).toBe(true);
      expect(busy('Graph')).toBe(false);

      // Off, the dagboard again, with no placeholder
      press(button('Graph'));
      expect(pressed('Graph')).toBe(false);
      expect(skeleton('graph')).toBeNull();
      await act(() => switched());
      expect(graphShown()).toBe(false);
    });

    it('turns Graph on for the expanded graph where it was closed expanded, its placeholder the whole height, with no split before it', async () => {
      await openPage();
      await showView('Graph');
      await click(button('Graph'));
      const splits: boolean[] = [];
      const stop = useLayoutStore.subscribe((state) =>
        splits.push(state.dashboardSplit)
      );

      press(button('Graph'));
      expect(busy('Graph')).toBe(true);
      expect(useViewSwitch.getState().pending?.view).toBe('graph');
      expect(skeleton('graph')!.parentElement!.style.height).toBe('100%');
      await act(() => switched());
      stop();
      expect(shownView()).toBe('graph');
      // never the split on the way
      expect(splits).not.toContain(true);
    });

    it('takes no second press until the first has made its switch', async () => {
      await openPage();

      press(button('Edit'));
      press(button('Edit'));
      expect(pressed('Edit')).toBe(true);
      await act(() => switched());
      expect(editMode()).toBe('layout');

      // and the next press after it
      await click(button('Edit'));
      expect(editMode()).toBeUndefined();
    });
  });

  it("shows every node's run state in the read-only graph as its box's border, done too, with a legend, as the editor does, with its own caption", async () => {
    await openPage();
    await showView('Split');
    await waitForPage(() =>
      expect(
        graph()!.querySelectorAll('[data-box-place]').length
      ).toBeGreaterThan(0)
    );
    const boxes = () => [
      ...graph()!.querySelectorAll<HTMLElement>("[data-tour='graph-node']"),
    ];
    await waitForPage(() =>
      expect(boxes().map((box) => box.dataset.runState)).toEqual(
        Array(6).fill('done')
      )
    );
    expect(boxes()[0]!.style.border).toContain('solid');
    expect(boxes()[0]!.getAttribute('aria-label')).toMatch(/, Done$/);
    const legend = graph()!.querySelector(
      "[data-tour='dagboard-graph-legend']"
    )!;
    // the compact graph's, each state's border alone, since its boxes have their kind's colour
    //
    expect(
      [...legend.querySelectorAll('li')].map((item) => item.textContent)
    ).toEqual(['done', 'running', 'queued', 'failed']);
    // over the graph, with its caption
    expect(graph()!.textContent).toContain(
      'Graph · read-only. Turn on Edit to change it.'
    );

    // The editor's boxes, the full view's, show their states too, under the full view's legend,
    // whose caption says how to connect
    await click(button('Edit'));
    await waitForPage(() =>
      expect(boxes().map((box) => box.dataset.runState)).toEqual(
        Array(6).fill('done')
      )
    );
    expect(boxes()[0]!.style.border).toContain('solid');
    expect(
      [
        ...graph()!.querySelectorAll(
          "[data-tour='dagboard-graph-legend'] li"
        ),
      ].map((item) => item.textContent)
    ).toEqual(['done', 'running', 'queued', 'failed', 'input']);
    expect(graph()!.textContent).toContain(
      'Graph · editing. Drag from an output to an input to connect them.'
    );
  });

  it('the read-only graph refuses to connect, where the editor connects', async () => {
    await openPage();
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    expect(handle(5, 'source').hasAttribute('data-connectable')).toBe(false);

    // a drag from an output to an input wires them in the editor
    await connect(5, 3);

    await click(button('Edit'));
    expect(editMode()).toBe('graph');
    expect(isDirty()).toBe(false);

    await connect(5, 3);
    expect(isDirty()).toBe(true);
  });

  it('the read-only graph refuses to delete, where the editor deletes', async () => {
    await openPage();
    await showView('Split');
    const wires = () => [
      ...graph()!.querySelectorAll<SVGGElement>('[data-wire-id]'),
    ];
    const clickWire = () =>
      act(() => {
        wires()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    const pressDelete = () =>
      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })
        );
      });
    await waitForPage(() => expect(wires().length).toBeGreaterThan(0));
    const shown = wires().length;

    // A click on a wire selects it, and Delete on the page deletes it
    clickWire();
    expect(wires()[0]!.hasAttribute('data-selected')).toBe(false);
    pressDelete();
    expect(wires()).toHaveLength(shown);

    await click(button('Edit'));
    expect(isDirty()).toBe(false);
    await waitForPage(() => expect(wires().length).toBeGreaterThan(0));
    const edited = wires().length;

    clickWire();
    expect(wires()[0]!.hasAttribute('data-selected')).toBe(true);
    pressDelete();
    await waitForPage(() => expect(isDirty()).toBe(true));
    expect(wires()).toHaveLength(edited - 1);
  });

  it('Edit off with changes shows the dagboard as it will be saved, computed with them, and keeps the unsaved changes, in every mode', async () => {
    const { calls } = await openPage();
    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    await connect(5, 3);
    expect(isDirty()).toBe(true);
    expect(unsaved()!.textContent).toContain('Unsaved changes');

    // in every mode
    await showView('Dagboard');
    expect(editMode()).toBe('layout');
    expect(isDirty()).toBe(true);

    // Edit off asks nothing, and computes the dagboard with its changes: the preview
    expect(calls).toHaveLength(1);
    await click(button('Edit'));
    expect(editMode()).toBeUndefined();
    expect(document.querySelector('.mantine-Modal-content')).toBeNull();
    await waitForPage(() => expect(calls).toHaveLength(2));
    expect(isDirty()).toBe(true);
    // its widgets aren't editable
    expect(
      document.querySelector("[data-tour='dagboard-add-floating']")
    ).toBeNull();

    // and Edit on again shows them still
    await click(button('Edit'));
    expect(isDirty()).toBe(true);
  });

  it('Discard puts the dagboard back as it was saved, and asks first only with more than one change', async () => {
    const { calls } = await openPage();
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const modalButton = (label: string) =>
      [...modal()!.querySelectorAll('button')].find(
        (b) => b.textContent === label
      )!;
    const discard = () =>
      unsaved()!.querySelector("[data-tour='dagboard-unsaved-discard']")!;
    const wire = async (source: number, target: number) => {
      await connect(source, target);
    };
    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());

    // one change goes at once, and the dagboard is as it was saved, still in edit mode
    await wire(5, 3);
    expect(isDirty()).toBe(true);
    await click(discard());
    expect(modal()).toBeNull();
    expect(isDirty()).toBe(false);
    expect(editMode()).toBe('graph');

    // two ask first: Cancel keeps them
    await wire(5, 3);
    await wire(5, 4);
    await click(discard());
    await waitForPage(() =>
      expect(modal()?.textContent).toContain('2 unsaved changes')
    );
    await click(modalButton('Cancel'));
    await waitForPage(() => expect(modal()).toBeNull());
    expect(isDirty()).toBe(true);

    // and once agreed, out of edit mode, the dagboard computes again as it was saved
    await click(button('Edit'));
    await waitForPage(() => expect(calls).toHaveLength(2));
    act(() => calls[1]!.end());
    await click(discard());
    await waitForPage(() => expect(modal()).not.toBeNull());
    await click(modalButton('Discard changes'));
    await waitForPage(() => expect(isDirty()).toBe(false));
    await waitForPage(() => expect(calls).toHaveLength(3));
  });

  it('Revert, and Ctrl/⌘+Z outside a text field, put back the last change at a time while Edit is on', async () => {
    await openPage();
    const revert = () =>
      unsaved()?.querySelector<HTMLElement>(
        "[data-tour='dagboard-unsaved-revert']"
      ) ?? null;
    // Ctrl+Z on `target`, as a keyboard sends it
    const ctrlZ = (target: Element) =>
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'z',
            code: 'KeyZ',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          })
        );
      });
    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    expect(revert()).toBeNull();

    // Two changes, then a Revert, leaves one
    await connect(5, 3);
    await connect(5, 4);
    await click(revert()!);
    await waitForPage(() => expect(revert()).not.toBeNull());
    expect(isDirty()).toBe(true);

    // In a text field, Ctrl+Z is its own undo of the typing
    const field = document.createElement('input');
    toolbar()!.append(field);
    ctrlZ(field);
    field.remove();
    expect(isDirty()).toBe(true);

    // Elsewhere, it reverts the last one, and the dagboard is as it was saved
    ctrlZ(document.body);
    await waitForPage(() => expect(isDirty()).toBe(false));
    expect(revert()).toBeNull();
    expect(editMode()).toBe('graph');

    // and a change after a Revert counts again
    await connect(5, 3);
    expect(isDirty()).toBe(true);
    expect(revert()).not.toBeNull();
  });

  it('Save, and Ctrl/⌘+S, open the dialog that saves the dagboard, while it has unsaved changes', async () => {
    await openPage();
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const ctrlS = (meta = false) => {
      const event = new KeyboardEvent('keydown', {
        key: 's',
        ctrlKey: !meta,
        metaKey: meta,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };

    // nothing to save: the browser doesn't save the page either
    expect(ctrlS().defaultPrevented).toBe(true);
    await waitForPage(() => expect(modal()).toBeNull());

    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    await connect(5, 3);

    await click(
      unsaved()!.querySelector("[data-tour='save-dashboard-button']")!
    );
    await waitForPage(() =>
      expect(modal()?.textContent).toContain('Save dagboard')
    );
    act(() => modals.closeAll());
    await waitForPage(() => expect(modal()).toBeNull());

    expect(ctrlS(true).defaultPrevented).toBe(true);
    await waitForPage(() =>
      expect(modal()?.textContent).toContain('Save dagboard')
    );
    act(() => modals.closeAll());
  });

  it('asks before leaving the dagboard with unsaved changes, out of edit mode too', async () => {
    await openPage();
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const home = toolbar()!.querySelector<HTMLAnchorElement>(
      "[data-tour='dagboard-toolbar-home']"
    )!;
    await click(button('Edit'));
    await showView('Split');
    await waitForPage(() => expect(handle(5, 'source')).not.toBeNull());
    await connect(5, 3);
    await click(button('Edit'));

    await click(home);
    await waitForPage(() =>
      expect(modal()?.textContent).toContain('Unsaved changes')
    );
    act(() => modals.closeAll());
  });

  describe('no unsaved changes without a change', () => {
    const modal = () =>
      document.querySelector<HTMLElement>('.mantine-Modal-content');
    const item = (id: number) =>
      document.querySelector<HTMLElement>(`.grid-stack-item[gs-id='${id}']`)!;
    // What the grid does once a widget is dropped or resized: it writes every widget's position
    // back, as it lays them out
    const gridStops = (id: number) => {
      const grid = item(id).closest<HTMLElement>('.grid-stack')! as unknown as {
        gridstack: {
          _gsEventHandler: Record<string, (event: Event, el: Element) => void>;
        };
      };
      act(() =>
        grid.gridstack._gsEventHandler.dragstop!(
          new Event('dragstop'),
          item(id)
        )
      );
    };

    it('entering and leaving edit mode, in the dagboard, the graph and the split, with a widget dropped back where it was, shows none, and leaving the dagboard asks nothing', async () => {
      const { router } = await openPage();
      await click(button('Edit'));
      await waitForPage(() => expect(item(3)).not.toBeNull());
      // The grid has one column in jsdom, so it lays Upper again out below Upper, narrower than
      // saved, and their minimum sizes aren't the grid's
      gridStops(3);
      expect(isDirty()).toBe(false);
      await showView('Graph');
      expect(editMode()).toBe('graph');
      await showView('Split');
      await showView('Dagboard');
      await click(button('Edit'));
      expect(isDirty()).toBe(false);

      // Edit from the split opens the graph's editor
      await showView('Split');
      await click(button('Edit'));
      expect(editMode()).toBe('graph');
      await click(button('Edit'));
      await showView('Dagboard');
      expect(isDirty()).toBe(false);

      await click(
        toolbar()!.querySelector("[data-tour='dagboard-toolbar-home']")!
      );
      await waitForPage(() => expect(router.state.location.pathname).toBe('/'));
      expect(modal()).toBeNull();
    });

    it('a widget the grid lays out anew shows them, until it is back as it was saved', async () => {
      await openPage();
      await click(button('Edit'));
      await waitForPage(() => expect(item(4)).not.toBeNull());
      // Upper again, below Upper, which taller pushes no widget down, where the grid, which
      // floats, would keep it
      const height = item(4).getAttribute('gs-h')!;

      item(4).setAttribute('gs-h', `${Number(height) + 1}`);
      gridStops(4);
      expect(isDirty()).toBe(true);

      item(4).setAttribute('gs-h', height);
      gridStops(4);
      expect(isDirty()).toBe(false);
    });
  });

  it("Share's PDF, Lay out as a report, opens the report, the one way to it, whose own controls take the toolbar's place, and its print dialog once the dagboard is idle", async () => {
    // the document's title as each print dialog opens, which a browser's Save as PDF names its file after
    const titles: string[] = [];
    const print = vi
      .spyOn(window, 'print')
      .mockImplementation(() => void titles.push(document.title));
    document.title = 'prices · Edition';
    const { router } = await openPage();
    await click(button('Edit'));

    await openPdf();
    await click(dialogPart('report'));

    expect(router.state.location.search).toMatchObject({
      layout: 'report',
      forcedTheme: 'light',
    });
    expect(editMode()).toBeUndefined();
    await waitForPage(() => expect(toolbar()).toBeNull());
    await waitForPage(() => expect(print).toHaveBeenCalledTimes(1));

    // the report's print stylesheet, and the footer of every printed page
    expect(
      document.querySelector('style[data-report-print]')!.textContent
    ).toContain('@page');
    const footer = document.querySelector('.report-print-footer')!;
    expect(footer.textContent).toContain('prices · Results of');
    expect(footer.textContent).toContain('Made with Edition');

    // the report's own Save as PDF prints too, and its menu keeps the PDF as an image
    const report = (tour: string) =>
      document.querySelector(`[data-tour='report-${tour}']`)!;
    await click(report('generate-pdf'));
    await waitForPage(() => expect(print).toHaveBeenCalledTimes(2));
    await click(report('pdf-options'));
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Download PDF (image)')
    );

    // which saves under the dagboard's name, not jsPDF's generated.pdf
    const save = vi.spyOn(html2pdf.pdf, 'save');
    await click(
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === 'Download PDF (image)'
      )!
    );
    await waitForPage(() => expect(save).toHaveBeenCalledWith('prices.pdf'));

    // both prints are titled as the image PDF is named, and the tab's title comes back after
    expect(titles).toEqual(['prices', 'prices']);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(document.title).toBe('prices · Edition');
  });

  it("Share's PDF, Save as PDF, closes the dialog and prints the layout on screen once the dagboard is idle, on the paper and orientation picked for it, in the light theme, and changes nothing else", async () => {
    const titles: string[] = [];
    const print = vi
      .spyOn(window, 'print')
      .mockImplementation(() => void titles.push(document.title));
    document.title = 'prices · Edition';
    const { router } = await openPage();

    await openPdf();
    // the locale's paper, in landscape
    expect((dialogPart('paper') as HTMLSelectElement).value).toBe('LETTER');
    expect(
      dialogPart('orientation').querySelector<HTMLInputElement>(
        'input[value="Landscape"]'
      )!.checked
    ).toBe(true);
    pickPaper('A4');
    await click(
      dialogPart('orientation').querySelector('input[value="Portrait"]')!
    );
    await click(dialogPart('save'));

    await waitForPage(() => expect(print).toHaveBeenCalledTimes(1));
    await waitForPage(() => expect(shareDialog()).toBeNull());
    const search = router.state.location.search as Record<string, string>;
    expect(search.forcedTheme).toBe('light');
    expect(search.layout).not.toBe('report');
    expect(toolbar()).not.toBeNull();
    const css = document.querySelector(
      'style[data-screen-print]'
    )!.textContent!;
    expect(css).toContain('size: 8.27in 11.69in;');
    expect(document.querySelector('style[data-report-print]')).toBeNull();
    const footer = document.querySelector('.report-print-footer')!;
    expect(footer.textContent).toContain('prices · Results of');
    // titled as the image PDF is named while the dialog is open, which Save as PDF names its file after
    expect(titles).toEqual(['prices']);

    // once the print dialog closes, the screen goes back to its theme and the tab to its title, with
    // no changes to save
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(document.title).toBe('prices · Edition');
    await waitForPage(() =>
      expect(document.querySelector('style[data-screen-print]')).toBeNull()
    );
    await waitForPage(() =>
      expect(
        (router.state.location.search as { forcedTheme?: string }).forcedTheme
      ).toBeUndefined()
    );
    expect(document.querySelector('.report-print-footer')).toBeNull();
    await click(button('Edit'));
    expect(isDirty()).toBe(false);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('Share opens its dialog on Link, which asks the storage where the dagboard lives, and then on the tab opened last', async () => {
    const share = vi.fn(async () => ({ where: 'browser' as const }));
    await openPage({ storage: { share } });

    await click(button('Share'));
    await waitForPage(() =>
      expect(
        document.querySelector("[data-testid='share-browser']")
      ).not.toBeNull()
    );
    expect(shareDialog()!.textContent).toContain('Share prices');
    expect(tab('link')!.getAttribute('aria-selected')).toBe('true');
    expect(tab('pdf')!.getAttribute('aria-selected')).toBe('false');
    expect(share).toHaveBeenCalledWith('prices', 'mine');
    expect(document.body.textContent).toContain(
      'prices is only in this browser. Keep it somewhere shared to get a link.'
    );

    // PDF, then closed and opened again: on PDF
    await click(tab('pdf')!);
    await waitForPage(() => expect(dialog()).not.toBeNull());
    expect(document.querySelector("[data-testid='share-browser']")).toBeNull();
    act(() => {
      shareDialog()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
    await waitForPage(() => expect(shareDialog()).toBeNull());
    await click(button('Share'));
    await waitForPage(() => expect(dialog()).not.toBeNull());
    expect(tab('pdf')!.getAttribute('aria-selected')).toBe('true');
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("has Share, which opens on PDF with no Link tab, where the storage can't say where the dagboard lives", async () => {
    // the tab opened last was Link, which this backend's dialog doesn't have
    sessionStorage.setItem('share-dialog-tab', 'link');
    await openPage({ storage: {} });
    expect(
      [...toolbar()!.querySelectorAll('button')].map(
        (b) => b.textContent || b.getAttribute('aria-label')
      )
    ).toEqual([
      'Add to favorites',
      'Edit',
      'Graph',
      'Share',
      'Full screen',
      'More',
    ]);

    await click(button('Share'));
    await waitForPage(() => expect(dialog()).not.toBeNull());
    expect(tab('link')).toBeNull();
    expect(tab('pdf')!.getAttribute('aria-selected')).toBe('true');
    expect(shareDialog()!.textContent).toContain('Share prices');
  });

  it('has the run status, which the input panel no longer shows', async () => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { slots: { dagboardToolbar: true } });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() =>
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
    );
    const indicators = () =>
      document.querySelectorAll("[data-tour='dagboard-run-indicator']");
    await waitForPage(() => expect(indicators()).toHaveLength(1), 3000);

    expect(toolbar()!.contains(indicators()[0]!)).toBe(true);
    // the canvas's chip, which counts bricks
    const chip = indicators()[0]!;
    expect(chip.textContent).toMatch(/^Building · \d+ of \d+ bricks$/);
    // no Details: a box or a wire of the graph has them
    expect(chip.querySelectorAll('button')).toHaveLength(1);
    expect(
      document.querySelector("[data-tour='dagboard-run-details-button']")
    ).toBeNull();
    await click(chip.querySelector("[aria-label='Cancel the run']")!);
    await waitForPage(() => expect(indicators()).toHaveLength(0));
  });

  it("shows the run's progress and its Cancel by the inputs on a phone, where the dagboard is only read and has no toolbar", async () => {
    const matchMedia = window.matchMedia;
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
    try {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage({ computeStream }, { slots: { dagboardToolbar: true } });
      await waitForPage(() => expect(calls).toHaveLength(1));
      act(() =>
        calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
      );
      const indicators = () =>
        document.querySelectorAll("[data-tour='dagboard-run-indicator']");
      await waitForPage(() => expect(indicators()).toHaveLength(1), 3000);
      expect(toolbar()).toBeNull();
      // In the inputs' card, on a line of its own above the fields and Refresh, since a phone's
      // card has no room for it beside them: it would leave the fields no width
      const inputs = indicators()[0]!.closest("[data-tour='dagboard-inputs']");
      expect(inputs).not.toBeNull();
      // Its line wraps where it's too short for all of its parts
      const indicator = indicators()[0] as HTMLElement;
      const fields = inputs!.querySelector("[data-tour='input-widget-wrapper-1']")!;
      expect(indicator.contains(fields)).toBe(false);
      expect(indicator.nextElementSibling!.contains(fields)).toBe(true);
      expect(indicator.style.getPropertyValue('--group-wrap')).toBe('wrap');
      await click(
        indicators()[0]!.querySelector("[data-tour='dagboard-run-cancel-button']")!
      );
      await waitForPage(() => expect(indicators()).toHaveLength(0));
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("has a shorter run chip on a phone, in edit mode from a wider window, which leaves the dagboard's name room, and the way home cut short first", async () => {
    const matchMedia = window.matchMedia;
    // a phone: under 48em and 37.5em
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
    try {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage({ computeStream }, { slots: { dagboardToolbar: true } });
      await waitForPage(() => expect(calls).toHaveLength(1));
      // As when the window narrowed while editing, which keeps the toolbar a phone has none of
      act(() => useLayoutStore.setState({ dashboardEditMode: 'layout' }));
      act(() =>
        calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
      );
      const chip = () =>
        toolbar()!.querySelector("[data-tour='dagboard-run-indicator']");
      await waitForPage(() => expect(chip()).not.toBeNull(), 3000);
      // its dot says that it builds
      expect(chip()!.textContent).toMatch(/^\d+ of \d+ bricks$/);
      const home = toolbar()!.querySelector<HTMLElement>(
        "[data-tour='dagboard-toolbar-home']"
      )!;
      expect(home.textContent).toBe('Your dagboards');
      expect(home.getAttribute('data-truncate')).toBe('end');
      // Its part of the breadcrumb shrinks first
      expect(getComputedStyle(home.closest('li')!).flexShrink).toBe('2');
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
