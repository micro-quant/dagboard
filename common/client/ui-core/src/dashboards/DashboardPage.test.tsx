// @vitest-environment jsdom
// The dagboard page under a scope with no orgs, with widgets the app doesn't have, a snapshot, a
// run, the right-click menu and the first-use tips, a dagboard built with an older library,
// a dagboard from outside the app, and the subdagboards a phone shows in its place.
// The toolbar's tests are in DashboardPage.*.test.tsx.

// First, so its mock of Iconify comes before any module that imports Iconify
import {
  assistantShown,
  closeAssistant,
  container,
  phoneScreen,
  renderPage,
  renewRoot,
  root,
  waitForPage,
} from './DashboardPage.testing.tsx';
import { act, lazy } from 'react';
import type {
  Bundles,
  DagboardSource,
  InstalledWidget,
  Sandbox,
} from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { LibraryNote } from '@microquant/contracts/sources';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import unknownWidgets from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/unknown-widgets.json';
import { createWidgetRegistry } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import useAiChatStore from '../core/ai-assistant/store/useAiChatStore.ts';
import { fakeBackend, type FakePorts } from '../core/backend/fake-backend.ts';
import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import { useUntrustedStore } from '../core/bundles/untrusted/untrusted-store.ts';
import useLayoutStore from '../core/hooks/useLayoutStore.ts';
import type { ShellSlots } from '../core/layouts/main-layout/ShellSlots.tsx';
import { canShow } from '../core/tips/anchors.ts';
import { tipsOf } from '../core/tips/tip-sets.ts';
import { useTipsStore } from '../core/tips/useTipsStore.ts';
import { defaultWidgets } from './widgets/widgetRegistry.ts';

describe('the dagboard page under a scope with no orgs', () => {
  it('opens the dagboard from the repository, and shows its tabs', async () => {
    // The page computes the DAG when it opens. Node 2's output picks the subdagboard, and here it
    // returns no values.
    const { computeStream, calls } = fakeComputeStream();
    const { get } = await renderPage({ computeStream });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    // Lets the fakes answer and the page render
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );

    expect(get.mock.calls).toEqual([
      [{ org: 'local', bucket: 'mine', id: 'prices' }],
    ]);
    expect(container.textContent).toContain('Echo');
    expect(calls).toHaveLength(1);
    await waitForPage(
      () =>
        expect(document.getElementById('finished-computing')).not.toBeNull(),
      3000
    );
  });
});

describe("a dagboard with widgets the app doesn't have", () => {
  it('shows a placeholder in place of each, and computes with their saved values', async () => {
    const dagboard = unknownWidgets as unknown as DagboardJson;
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { dagboard });
    await waitForPage(() => expect(calls).toHaveLength(1));
    // the bricks below them compute with what the dagboard saved
    expect(calls[0]!.req.outputFixtures).toEqual({
      1: dagboard.defaultValues!['1'],
      3: dagboard.defaultValues!['3'],
      4: dagboard.defaultValues!['4'],
    });
    await waitForPage(() =>
      expect(container.textContent).toContain('Sankey Chart')
    );

    const text = container.textContent!;
    for (const shown of [
      'Colour',
      'Color Picker',
      'Suffix',
      'Emoji Picker',
      'Where it goes',
    ]) {
      expect(text).toContain(shown);
    }
    expect(text.split("This brick isn't available here.")).toHaveLength(4);
  });

  it("offers neither settings nor another type in layout mode, only what's saved with it", async () => {
    const dagboard = unknownWidgets as unknown as DagboardJson;
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { dagboard });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => calls[0]!.end());
    await waitForPage(() =>
      expect(container.textContent).toContain('Sankey Chart')
    );
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));

    const editButton = () =>
      container.querySelector<HTMLButtonElement>(
        "[data-tour='viz-widget-Sankey Chart-3'] [data-tour='widget-edit']"
      );
    await waitForPage(() => expect(editButton()).not.toBeNull());
    await act(async () => editButton()!.click());

    await waitForPage(() =>
      expect(document.body.textContent).toContain(
        "This brick isn't available here, so its settings and type can't be changed."
      )
    );
    const editor = document.querySelector("[data-tour='node-editor']")!;
    expect(editor.textContent).toContain('Sankey Chart');
    expect(editor.textContent).not.toContain('Change Viz Brick');
    const tabs = [...editor.querySelectorAll('[role=tab]')].map(
      (tab) => tab.textContent
    );
    expect(tabs).toEqual(['Inputs', 'Outputs']);
    expect(editor.textContent).toContain('Remove');
  });

  it('draws them once a registry has them', async () => {
    const STR = { type: 'str', container: 'scalar' } as const;
    const widgets = createWidgetRegistry([
      ...defaultWidgets,
      {
        config: {
          kind: 'input',
          subType: 'Color Picker',
          icon: 'tabler:palette',
          inputs: [],
          outputs: [{ name: 'color', ...STR }],
          settings: [],
        },
        Component: lazy(async () => ({
          default: ({ outputs }) => <span>Picked {outputs.color}</span>,
        })),
      },
      {
        config: {
          kind: 'visualization',
          subType: 'Sankey Chart',
          icon: 'tabler:chart-sankey',
          inputs: [{ name: 'flows', ...STR }],
          outputs: [{ name: 'selected', ...STR }],
          settings: [],
          layout: { col: 0, row: 0, w: 6, h: 3 },
        },
        Component: lazy(async () => ({
          default: ({ inputs, outputs }) => (
            <span>
              Sankey of {inputs.flows} at {outputs.selected}
            </span>
          ),
        })),
      },
    ]);
    const dagboard = unknownWidgets as unknown as DagboardJson;
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { dagboard, widgets });
    await waitForPage(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.req.outputFixtures).toEqual({
      1: dagboard.defaultValues!['1'],
      3: dagboard.defaultValues!['3'],
      4: dagboard.defaultValues!['4'],
    });
    // the Sankey's input, which the brick that joins the colour and the suffix returns
    act(() => {
      calls[0]!.send(
        { computationUuid: 'c-1' },
        {
          results: {
            id: 3,
            inputs: {
              items: [{ name: 'flows', value: { scalar: { string: 'red!' } } }],
            },
          },
        }
      );
      calls[0]!.end();
    });

    // they draw with their saved values and their inputs, and only the Emoji Picker is missing
    await waitForPage(() => {
      expect(container.textContent).toContain('Picked red');
      expect(container.textContent).toContain('Sankey of red! at north');
    });
    const text = container.textContent!;
    expect(text.split("This brick isn't available here.")).toHaveLength(2);
    expect(text).toContain('Emoji Picker');
  });
});

describe('a dagboard with a snapshot', () => {
  it("shows the snapshot's values before the first run yields, with #snapshot-shown", async () => {
    const { computeStream, calls } = fakeComputeStream();
    // Node 2's output picks the subdagboard
    const get = vi.fn().mockResolvedValue({ results: [{ id: 2 }] });
    await renderPage({ computeStream }, { snapshots: { get } });
    await waitForPage(() => expect(calls).toHaveLength(1));
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    expect(document.getElementById('snapshot-shown')).not.toBeNull();
    expect(get.mock.calls).toEqual([
      [{ org: 'local', bucket: 'mine', id: 'prices' }],
    ]);

    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(
      () =>
        expect(document.getElementById('finished-computing')).not.toBeNull(),
      3000
    );
    expect(container.textContent).toContain('Upper case');
  });

  it("opens as one without a snapshot when the snapshot can't be read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { computeStream, calls } = fakeComputeStream();
    const get = vi.fn().mockRejectedValue(new Response(null, { status: 503 }));
    await renderPage({ computeStream }, { snapshots: { get } });
    await waitForPage(() => expect(calls).toHaveLength(1));
    expect(get).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('Upper case');

    act(() =>
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
    );
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    expect(document.getElementById('snapshot-shown')).toBeNull();
  });
});

describe('a dagboard built with an older library', () => {
  const NOTE: LibraryNote = {
    built: '2026.3.1',
    app: '2026.10.2',
    changed: ['_root.lib/brickutils/txt.upper', '_root.lib/examples/stats.fit'],
    removed: ['_root.lib/examples/old'],
    complete: true,
    notes: 'https://example.test/releases/2026.10.2',
  };
  const note = () => document.querySelector('[data-testid="library-note"]');
  const sources = (libraryNote: () => Promise<LibraryNote | null>) => ({
    list: async () => ({ sources: [], kinds: [] }),
    libraryNote: vi.fn(libraryNote),
  });

  it('says so, with the bricks it uses that changed or went away since, and the notes of the release, until closed', async () => {
    const { computeStream, calls } = fakeComputeStream();
    const workspaceSources = sources(async () => NOTE);
    await renderPage({ computeStream }, { workspaceSources });
    await waitForPage(() => expect(note()).not.toBeNull());
    expect(workspaceSources.libraryNote.mock.calls).toEqual([
      [{ org: 'local', bucket: 'mine', id: 'prices' }],
    ]);
    expect(note()!.textContent).toBe(
      'Built with an older library' +
        'prices was built with the library of 2026.03, and this app has 2026.10.2.' +
        'Since then, the library changed the code of the Logic Bricks it uses brickutils/txt.upper and examples/stats.fit.' +
        'It uses examples/old, which the library no longer has.' +
        "What's new in 2026.10.2"
    );
    expect(
      note()!.querySelector('[data-testid="library-notes"]')!.getAttribute('href')
    ).toBe(NOTE.notes);
    // It still runs
    await waitForPage(() => expect(calls).toHaveLength(1));

    act(() =>
      note()!
        .querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
        .click()
    );
    expect(note()).toBeNull();
  });

  it("says when the app can't tell which bricks changed", async () => {
    const { computeStream } = fakeComputeStream();
    await renderPage(
      { computeStream },
      {
        workspaceSources: sources(async () => ({
          ...NOTE,
          changed: [],
          removed: [],
          complete: false,
          notes: undefined,
        })),
      }
    );
    await waitForPage(() => expect(note()).not.toBeNull());
    expect(note()!.textContent).toContain(
      "The app doesn't know the library's releases since 2026.03, so it can't tell which of the Logic Bricks it uses changed."
    );
    expect(note()!.querySelector('[data-testid="library-notes"]')).toBeNull();
  });

  it('says when the app has a new major version of the library, and names a semver one as itself', async () => {
    const { computeStream } = fakeComputeStream();
    await renderPage(
      { computeStream },
      {
        workspaceSources: sources(async () => ({
          ...NOTE,
          built: '1.4.0',
          app: '2.0.1',
          changed: [],
          removed: ['_root.lib/examples/old'],
          notes: 'https://example.test/releases/v2.0.1',
        })),
      }
    );
    await waitForPage(() => expect(note()).not.toBeNull());
    expect(note()!.textContent).toBe(
      'Built with an older library' +
        'prices was built with the library of v1.4.0, and this app has v2.0.1.' +
        "That's a new major version: some Logic Bricks' inputs or outputs changed." +
        'It uses examples/old, which the library no longer has.' +
        "What's new in v2.0.1"
    );
  });

  it("shows none for one built with the app's library, or that can't be read, or without sources side by side", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const workspaceSources of [
      sources(async () => null),
      sources(() => Promise.reject(new Error('unavailable'))),
      undefined,
    ]) {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage(
        { computeStream },
        { ...(workspaceSources && { workspaceSources }) }
      );
      await waitForPage(() => expect(calls).toHaveLength(1));
      if (workspaceSources) {
        await waitForPage(() =>
          expect(workspaceSources.libraryNote).toHaveBeenCalled()
        );
      }
      expect(note()).toBeNull();
      act(() => root.unmount());
      renewRoot();
    }
  });
});

describe('a run on the dagboard page', () => {
  const indicator = () =>
    document.querySelector("[data-tour='dagboard-run-indicator']");
  // What screen readers say of the run, from its status region
  const said = () =>
    document.querySelector('[data-testid="dagboard-run-status"][role="status"]')!
      .textContent;

  it('shows once the run has taken a second, and Cancel stops it, with #finished-computing after', async () => {
    // The run's clock, which moves only as the test moves it, so that the second the run takes
    // doesn't depend on how fast the page renders. The page's timers stay real.
    vi.useFakeTimers({ toFake: ['Date'] });
    const { computeStream, calls } = fakeComputeStream();
    try {
      await renderPage({ computeStream });
      await waitForPage(() => expect(calls).toHaveLength(1));
      // node 2 picks the subdagboard, and the page waits for it
      act(() =>
        calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
      );
      await waitForPage(() =>
        expect(container.textContent).toContain('Upper case')
      );
      expect(indicator()).toBeNull();
      expect(said()).toBe('');

      // Not yet just before the second, once the indicator's clock has ticked
      vi.advanceTimersByTime(999);
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(indicator()).toBeNull();
      expect(said()).toBe('');

      vi.advanceTimersByTime(1);
      await waitForPage(() => expect(indicator()).not.toBeNull());
      expect(indicator()!.textContent).toContain('of 6 nodes');
      // Said once, in the same words while it runs, as the region's own clock ticks too
      await waitForPage(() => expect(said()).toBe('Running'));
      const cancel = document.querySelector<HTMLButtonElement>(
        "[data-tour='dagboard-run-cancel-button']"
      )!;
      await act(async () => cancel.click());

      expect(calls[0]!.signal?.aborted).toBe(true);
      await waitForPage(() => expect(indicator()).toBeNull());
      expect(said()).toMatch(/^Cancelled after 1s: \d of 6 nodes done$/);
    } finally {
      vi.useRealTimers();
    }
    // the PDF service and the e2e tests wait for it, 2 seconds after the first run ends
    await waitForPage(
      () =>
        expect(document.getElementById('finished-computing')).not.toBeNull(),
      3000
    );
  });

  it('shows the dagboard, its error and a line for the subdagboard when the run fails before node 2 picks it, in place of a loader for good', async () => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream });
    await waitForPage(() => expect(calls).toHaveLength(1));
    // the page waits for node 2 while the run goes on
    expect(container.textContent).not.toContain('Upper case');

    act(() => calls[0]!.end(new Error('Failed to fetch')));
    await waitForPage(() =>
      expect(container.textContent).toContain("Couldn't compute the dagboard")
    );
    // The error banner, an alert, says it, and the run's status region doesn't say it again
    expect(
      document.querySelector('[data-testid="dagboard-run-status"]')!.textContent
    ).toBe('');
    // with its inputs, its panels and the error's details, which were hidden under a loader
    const tour = (id: string) =>
      document.querySelector(`[data-tour='dagboard-${id}']`);
    expect(tour('inputs')).not.toBeNull();
    expect(tour('error-details-button')).not.toBeNull();
    expect(container.textContent).toContain('Upper again');
    // the side says there's nothing to show, with no loader left
    expect(container.textContent).toContain('No results yet');
  });

  it('shows the dagboard and its error on a phone opened on its subdagboard when the run fails before node 2 picks it, in place of a loader for good', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
    );
    const { computeStream, calls } = fakeComputeStream();
    await renderPage(
      { computeStream },
      {
        history: createMemoryHistory({
          // as the app's own navigation writes it, a string
          initialEntries: ['/?layout=xs&subdag=%220%22'],
        }),
      }
    );
    await waitForPage(() => expect(calls).toHaveLength(1));
    // the page waits for node 2 while the run goes on
    expect(container.textContent).not.toContain('Upper case');

    act(() => calls[0]!.end(new Error('Failed to fetch')));
    await waitForPage(() =>
      expect(container.textContent).toContain("Couldn't compute the dagboard")
    );
    expect(
      document.querySelector("[data-tour='dagboard-error-details-button']")
    ).not.toBeNull();
    expect(container.textContent).toContain('Upper case');
  });

  describe('on a phone opened on its subdagboards', () => {
    // node 2, and each node of `more`, a copy of it, picks the subdagboard `other`, which the
    // repository answers with the same dagboard
    const openOnPhone = async (more: number[]) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
      );
      const dagboard = structuredClone(
        settingsAndLayouts
      ) as unknown as DagboardJson;
      const nodes = dagboard.dag!.nodes!;
      nodes['2']!.function!.outputs = [
        { name: '_target', spec: { dataType: { scalar: 'STRING' } } },
      ];
      for (const id of more) {
        nodes[id] = structuredClone(nodes['2']!);
        dagboard.subdagboardSelector!.push({
          id,
          subdagboardPosition: 'SUBDAGBOARD_RIGHT',
        });
      }
      const { computeStream, calls } = fakeComputeStream();
      await renderPage(
        { computeStream },
        {
          dagboard,
          history: createMemoryHistory({
            initialEntries: ['/?layout=xs&subdag=%220%22'],
          }),
        }
      );
      await waitForPage(() => expect(calls).toHaveLength(1));
      act(() => {
        for (const id of [2, ...more]) {
          calls[0]!.send(
            { computationUuid: 'c-1' },
            {
              results: {
                id,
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
        }
        calls[0]!.end();
      });
      // the subdagboard's runs
      await waitForPage(() =>
        expect(calls.length).toBeGreaterThanOrEqual(2)
      );
      act(() => calls.slice(1).forEach((call) => call.end()));
      await waitForPage(() =>
        expect(container.textContent).toContain('Upper case')
      );
    };
    // The regions shown, each with the text of what names it, or null when nothing does
    const regions = () =>
      [...document.querySelectorAll('[role="region"]')].map(
        (region) =>
          document.getElementById(region.getAttribute('aria-labelledby') ?? '')
            ?.textContent ?? null
      );

    it('shows its one subdagboard as a plain block, with no region named by a control that isn\'t there', async () => {
      await openOnPhone([]);
      expect(regions()).toEqual([]);
    });

    it('shows each of its subdagboards in a region named by the control that opens it', async () => {
      await openOnPhone([7]);
      expect(document.querySelectorAll('[role="region"]')).toHaveLength(2);
      expect(regions()).toEqual(['other', 'other']);
    });
  });

  it('keeps what the user changed in the subdagboard when a run picks it again with the same values, and opens it anew for others', async () => {
    // node 2 picks the subdagboard `other`, which the repository answers with the same dagboard
    const dagboard = structuredClone(
      settingsAndLayouts
    ) as unknown as DagboardJson;
    dagboard.dag!.nodes!['2']!.function!.outputs = [
      { name: '_target', spec: { dataType: { scalar: 'STRING' } } },
      { name: 'tickers', spec: { dataType: { scalar: 'STRING' } } },
    ];
    const pick = (tickers: string) => ({
      results: {
        id: 2,
        results: {
          items: [
            {
              name: '_target',
              value: { scalar: { string: 'local.mine/other' } },
            },
            { name: 'tickers', value: { scalar: { string: tickers } } },
          ],
        },
      },
    });
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { dagboard });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, pick('MSFT'));
      calls[0]!.end();
    });
    // the subdagboard's run
    await waitForPage(() => expect(calls).toHaveLength(2));
    act(() => {
      calls[1]!.send({ computationUuid: 'c-2' }, { results: { id: 2 } });
      calls[1]!.end();
    });
    const texts = () => [
      ...document.querySelectorAll<HTMLInputElement>('input'),
    ];
    const type = (input: HTMLInputElement, value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await waitForPage(() => expect(texts()).toHaveLength(2));
    // the user changes the subdagboard's input, which runs it
    type(texts()[1]!, 'mine');
    await waitForPage(() => expect(calls).toHaveLength(3));
    act(() => calls[2]!.end());

    // the dagboard runs again, and node 2 picks the same subdagboard with the same values
    type(texts()[0]!, 'again');
    await waitForPage(() => expect(calls).toHaveLength(4));
    act(() => {
      calls[3]!.send({ computationUuid: 'c-4' }, pick('MSFT'));
      calls[3]!.end();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(calls).toHaveLength(4);
    expect(texts().map((input) => input.value)).toEqual(['again', 'mine']);

    // other values open it anew, with its saved inputs
    type(texts()[0]!, 'once more');
    await waitForPage(() => expect(calls).toHaveLength(5));
    act(() => {
      calls[4]!.send({ computationUuid: 'c-5' }, pick('AAPL'));
      calls[4]!.end();
    });
    await waitForPage(() => expect(calls).toHaveLength(6));
    expect(texts().map((input) => input.value)).toEqual(['once more', 'hello']);
  });

  it('cancels the run when the page closes', async () => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream });
    await waitForPage(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.signal?.aborted).toBe(false);

    act(() => root.unmount());
    expect(calls[0]!.signal?.aborted).toBe(true);
    // afterEach unmounts it again
    renewRoot();
  });
});

describe('the right-click menu', () => {
  // Right-clicks the dagboard, and says whether the browser's own menu is left to open
  const rightClick = () => {
    let browserMenu = false;
    act(() => {
      browserMenu = document
        .getElementById('dashboard-root')!
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
    });
    return browserMenu;
  };

  // Renders the page, viewOnly or not, with the storage port when given, and waits for its
  // dagboard to show
  const openPage = async (
    viewOnly?: boolean,
    storage?: FakePorts['storage']
  ) => {
    const { computeStream, calls } = fakeComputeStream();
    const page = await renderPage({ computeStream }, { viewOnly, storage });
    await waitForPage(() => expect(calls).toHaveLength(1));
    // node 2 picks the subdagboard
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    return page;
  };

  // Opens the dagboard's settings from the menu, in layout mode
  const openSettings = async () => {
    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    rightClick();
    const item = () =>
      [...document.querySelectorAll<HTMLElement>('button')].find((button) =>
        button.textContent?.includes('Dagboard settings')
      );
    await waitForPage(() => expect(item()).toBeDefined());
    await act(async () => item()!.click());
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Refresh on input change')
    );
  };

  it('offers to edit the dagboard', async () => {
    await openPage();

    const browserMenu = rightClick();

    expect(browserMenu).toBe(false);
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Edit Dashboard')
    );
  });

  it("leaves a text field's menu, with its Cut, Copy and Paste, to the browser", async () => {
    await openPage();
    const field = document.querySelector<HTMLInputElement>(
      '#dashboard-root input[type="text"], #dashboard-root input:not([type])'
    )!;

    let browserMenu = false;
    act(() => {
      browserMenu = field.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      );
    });

    expect(browserMenu).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(document.body.textContent).not.toContain('Edit Dashboard');
  });

  // Mantine's hotkeys, which the menu's own Escape is one of, skip a key typed in a field
  it('closes on Escape while the focus is in a field', async () => {
    await openPage();
    const field = document.querySelector<HTMLInputElement>(
      '#dashboard-root input'
    )!;
    act(() => field.focus());
    rightClick();
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Edit Dashboard')
    );

    act(() => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });

    await waitForPage(() =>
      expect(document.body.textContent).not.toContain('Edit Dashboard')
    );
  });

  it("opens no menu of its own on a phone, where the dagboard is only read: no Edit Dashboard, which a long-press opened by accident, and no Share…", async () => {
    phoneScreen();
    await openPage();

    rightClick();

    // As long as the menu takes to show where it has something in it
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(document.body.textContent).not.toContain('Share…');
    expect(document.body.textContent).not.toContain('Edit Dashboard');
  });

  it("offers Share…, which opens Share on its PDF tab, the one way to the report and its layout, in place of View Report and Edit Report, here in studio's page too, with no toolbar", async () => {
    // the tab opened last was Link
    sessionStorage.setItem('share-dialog-tab', 'link');
    const { router } = await openPage(false, {
      share: async () => ({ where: 'browser' }),
    });

    rightClick();
    const item = () =>
      [...document.querySelectorAll<HTMLElement>('button')].find((button) =>
        button.textContent?.includes('Share…')
      );
    await waitForPage(() => expect(item()).toBeDefined());
    expect(document.body.textContent).not.toContain('View Report');
    expect(document.body.textContent).not.toContain('Edit Report');
    await act(async () => item()!.click());

    const pdf = () =>
      document.querySelector<HTMLElement>("[data-tour='pdf-dialog']");
    await waitForPage(() => expect(pdf()).not.toBeNull());
    expect(
      document
        .querySelector("[data-tour='share-dialog-pdf']")!
        .getAttribute('aria-selected')
    ).toBe('true');
    expect(
      document.querySelector("[data-tour='share-dialog-link']")
    ).not.toBeNull();

    // Edit report layout opens the report in layout mode, with its Page Setup
    await act(async () =>
      pdf()!
        .querySelector<HTMLElement>("[data-tour='pdf-dialog-edit-report']")!
        .click()
    );
    await waitForPage(() =>
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    );
    expect(router.state.location.search).toMatchObject({ layout: 'report' });
    expect(useLayoutStore.getState().dashboardEditMode).toBe('layout');
    await waitForPage(() =>
      expect(document.body.textContent).toContain('Page Setup')
    );
  });

  it("opens the dagboard's settings, which keep its results with it for a backend with storage", async () => {
    const { saveUserSettings } = await openPage(false, {
      status: async () => ({ location: 'browser', persisted: false }),
    });

    await openSettings();
    const keep = () =>
      document.querySelector<HTMLInputElement>(
        '[data-tour="form-keepResults"]'
      );
    expect(keep()?.checked).toBe(false);
    await act(async () => keep()!.click());
    await act(async () =>
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent === 'Save')!
        .click()
    );

    await waitForPage(() =>
      expect(saveUserSettings).toHaveBeenCalledWith(
        'local',
        'mine',
        expect.objectContaining({
          siteAppearance: expect.objectContaining({
            styles: expect.objectContaining({ committedResults: ['prices'] }),
          }),
        })
      )
    );
  });

  it("opens the dagboard's settings without them for a backend without storage, as studio's", async () => {
    await openPage();

    await openSettings();

    expect(document.body.textContent).not.toContain('Keep its results');
  });

  it("doesn't open on a page that only shows the dagboard", async () => {
    await openPage(true);

    const browserMenu = rightClick();

    expect(browserMenu).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(document.body.textContent).not.toContain('Edit Dashboard');
    expect(document.body.textContent).not.toContain('Share…');
  });
});

describe("the page's first-use tips", () => {
  afterEach(() => {
    useAiChatStore.setState({ thread: undefined, pendingQuestion: undefined });
    closeAssistant();
  });

  // The sets whose trigger the page holds
  const held = () =>
    Object.entries(useTipsStore.getState().requests)
      .filter(([, count]) => count! > 0)
      .map(([set]) => set);

  // Renders the page, viewOnly or not, and waits for its dagboard to show
  const openPage = async (viewOnly?: boolean, slots?: ShellSlots) => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { viewOnly, slots });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
  };

  it("holds the view set's trigger in view mode, and the edit and Graph sets' in theirs", async () => {
    await openPage();
    expect(held()).toEqual(['dagboard-view']);

    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    expect(held()).toEqual(['dagboard-edit']);

    act(() => useLayoutStore.getState().setDashboardEditMode('graph'));
    expect(held()).toEqual(['dagboard-edit', 'dagboard-graph']);
  });

  it("doesn't hold the view set's trigger on a dagboard with nothing in it, so its tips wait for one with bricks", async () => {
    const { computeStream, calls } = fakeComputeStream();
    const empty = {
      dag: { nodes: {}, arcs: [] },
      tabs: [{ name: 'Tab 1', outputPanels: [{ title: '' }] }],
    } as unknown as DagboardJson;
    await renderPage({ computeStream }, { dagboard: empty });
    await waitForPage(() =>
      expect(
        container.querySelector("[data-tour='output-panel-0']")
      ).not.toBeNull()
    );
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => calls[0]!.end());
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(held()).toEqual([]);

    act(() => useLayoutStore.getState().setDashboardEditMode('layout'));
    expect(held()).toEqual(['dagboard-edit']);
  });

  it("holds none while the first compute runs, and the view set's once it has ended, so no tip covers the results as they come", async () => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage({ computeStream }, { slots: { dagboardToolbar: true } });
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() =>
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } })
    );
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    expect(held()).toEqual([]);

    act(() => calls[0]!.end());
    await waitForPage(() => expect(held()).toEqual(['dagboard-view']));
  });

  it("points the view set at the toolbar's Edit, Graph and Share, where the toolbar shows", async () => {
    // The view set's tips that find their anchor on the page, which has no Refresh, since this
    // dagboard hides it
    const shown = () =>
      tipsOf('dagboard-view', undefined, false)
        .filter((tip) => canShow(tip))
        .map(({ anchor }) => anchor);

    await openPage(false, { dagboardToolbar: true });
    expect(shown()).toEqual([
      'dagboard-inputs',
      'dagboard-toolbar-edit',
      'dagboard-toolbar-graph',
      'dagboard-toolbar-share',
    ]);

    act(() => root.unmount());
    renewRoot();
    await openPage();
    // as in studio, the toolbar's tips have no anchor, and the main menu's are in the header, which
    // this page doesn't render
    expect(shown()).toEqual(['dagboard-inputs']);
  });

  it('explains the dagboard: the assistant opens and asks about this one', async () => {
    await openPage();
    act(() => useTipsStore.getState().explainDagboard!());

    expect(assistantShown()).toBe(true);
    const question = useAiChatStore.getState().pendingQuestion!;
    expect(question).toContain('Dagboard: prices');
    expect(question).toContain('- Logic Brick test.shared/examples/upper');
  });

  it('holds none on a page that only shows the dagboard', async () => {
    await openPage(true);

    expect(held()).toEqual([]);
    expect(useTipsStore.getState().explainDagboard).toBeUndefined();
  });

  it('lets go of them all when the page closes', async () => {
    await openPage();
    act(() => root.unmount());

    expect(held()).toEqual([]);
    expect(useTipsStore.getState().explainDagboard).toBeUndefined();
    // afterEach unmounts it again
    renewRoot();
  });
});

describe('a dagboard from outside the app', () => {
  afterEach(() => {
    act(() => useUntrustedStore.getState().discard());
  });

  // settings-and-layouts, whose brick is one of the workspace's own, with Refresh
  const fromOutside = (() => {
    const dagboard = structuredClone(
      settingsAndLayouts
    ) as unknown as DagboardJson;
    dagboard.dag!.nodes!['2']!.function!.functionId = 'mine/upper';
    dagboard.settings!.hideRefreshButton = false;
    return dagboard;
  })();
  const SOURCE: DagboardSource = {
    dagboard: 'prices',
    file: 'prices.zip',
    trusted: '2026-10-01T09:30:00Z',
    bricks: { 'mine/upper': 'hash-1' },
    changed: ['mine/upper'],
  };
  const banner = () =>
    document.querySelector<HTMLElement>(
      "[data-testid='changed-source-banner']"
    );
  const toolbar = () =>
    document.querySelector("[data-tour='dagboard-toolbar']");
  const refresh = () =>
    document.querySelector<HTMLButtonElement>("[data-tour='dagboard-refresh']");
  // The input panel's inputs, which a dagboard that runs nothing disables
  const inputs = () => [
    ...document.querySelectorAll<HTMLInputElement>(
      '#dashboard-root input:not([type=hidden])'
    ),
  ];
  const buttonNamed = (label: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === label
    )!;
  const click = async (element: Element) =>
    act(async () => (element as HTMLElement).click());

  it('opens a dagboard whose bricks another import changed locked, under the banner, and trusting it again runs it', async () => {
    const { computeStream, calls } = fakeComputeStream();
    const source = vi
      .fn()
      .mockResolvedValueOnce(SOURCE)
      .mockResolvedValue({ ...SOURCE, changed: [] });
    const trust = vi.fn().mockResolvedValue({ ...SOURCE, changed: [] });
    const get = vi.fn().mockResolvedValue({
      code: 'def handle(text):\n    return text.upper()\n',
    });
    await renderPage(
      { computeStream },
      {
        dagboard: fromOutside,
        // its last results: node 2's output picks the subdagboard
        snapshots: { get: vi.fn().mockResolvedValue({ results: [{ id: 2 }] }) },
        bundles: { source, trust },
        functionCatalog: { get },
        slots: { dagboardToolbar: true },
      }
    );
    await waitForPage(() => expect(banner()).not.toBeNull());

    expect(source.mock.calls).toEqual([['prices']]);
    expect(banner()!.textContent).toContain('prices.zip');
    expect(banner()!.textContent).toContain('mine/upper');
    // It shows its last results, runs nothing, and nothing leads to running or editing it
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    await waitForPage(
      () =>
        expect(document.getElementById('finished-computing')).not.toBeNull(),
      3000
    );
    expect(calls).toHaveLength(0);
    expect(toolbar()).toBeNull();
    expect(refresh()!.disabled).toBe(true);
    expect(inputs().length).toBeGreaterThan(0);
    expect(inputs().every((input) => input.disabled)).toBe(true);

    // The dialog shows the brick's code as the workspace has it now
    await click(buttonNamed('Review and trust…', banner()!));
    await waitForPage(() =>
      expect(
        document.querySelector("[data-testid='trust-code']")?.textContent
      ).toContain('text.upper()')
    );
    expect(get.mock.calls).toEqual([['mine/upper']]);
    const dialog = document
      .querySelector<HTMLElement>("[data-testid='trust-files']")!
      .closest<HTMLElement>('section')!;
    expect(dialog.textContent).toContain('changed');
    expect(document.body.textContent).toContain(
      'Python code that runs on this computer and can reach the internet'
    );
    expect(document.body.textContent).toContain(
      "can't read or change the workspace, but they get the inputs and data files their dagboards give them"
    );

    await click(buttonNamed('Trust and keep'));
    expect(trust.mock.calls).toEqual([['prices']]);
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    expect(banner()).toBeNull();
    expect(toolbar()).not.toBeNull();
    expect(refresh()!.disabled).toBe(false);
  });

  it('Cancel leaves it locked, and a failed trust says why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { computeStream, calls } = fakeComputeStream();
    const trust = vi
      .fn()
      .mockRejectedValue(
        new Response('{"code":5,"message":"not found"}', { status: 404 })
      );
    await renderPage(
      { computeStream },
      {
        dagboard: fromOutside,
        bundles: { source: vi.fn().mockResolvedValue(SOURCE), trust },
        functionCatalog: { get: vi.fn().mockResolvedValue(null) },
      }
    );
    await waitForPage(() => expect(banner()).not.toBeNull());

    await click(buttonNamed('Review and trust…', banner()!));
    await waitForPage(() =>
      expect(document.body.textContent).toContain(
        "This Logic Brick isn't in your workspace anymore."
      )
    );
    await click(buttonNamed('Trust and keep'));
    await waitForPage(() =>
      expect(document.body.textContent).toContain("It wasn't trusted")
    );
    await click(buttonNamed('Cancel'));
    await waitForPage(() =>
      expect(document.querySelector("[data-testid='trust-files']")).toBeNull()
    );
    expect(banner()).not.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it.each([
    [
      'whose bricks no other import changed, as after the user edits them',
      { ...SOURCE, changed: [] },
    ],
    [
      'from a source added as a .zip by an earlier version of the app, whose record still loads',
      {
        ...SOURCE,
        file: 'from a source',
        origin: { kind: 'file', name: 'dagboards-main.zip' },
        changed: [],
      },
    ],
    ['with no source, as a sample or a dagboard the user made', null],
  ])('opens a dagboard %s as before, with no banner', async (_, recorded) => {
    const { computeStream, calls } = fakeComputeStream();
    await renderPage(
      { computeStream },
      {
        dagboard: fromOutside,
        bundles: { source: vi.fn().mockResolvedValue(recorded) },
      }
    );
    await waitForPage(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
      calls[0]!.end();
    });
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    expect(banner()).toBeNull();
    expect(refresh()!.disabled).toBe(false);
  });

  it("checks the bricks' code in the dialog as the workspace's library keeps them, named as the dialog lists them", async () => {
    const { computeStream } = fakeComputeStream();
    const code =
      'import requests\n\ndef handle(text):\n    return requests.get("https://example.com").text\n';
    const scan = vi.fn(async () => ({
      schemaVersion: 1,
      files: [
        {
          file: 'workspace/upper.py',
          hosts: ['example.com'],
          findings: [
            {
              rule: 'network' as const,
              name: 'requests.get',
              line: 4,
              column: 11,
              message: 'Calls requests.get, which contacts example.com',
              hosts: ['example.com'],
            },
          ],
        },
      ],
      hosts: ['example.com'],
    }));
    await renderPage(
      { computeStream },
      {
        dagboard: fromOutside,
        bundles: { source: vi.fn().mockResolvedValue(SOURCE) },
        functionCatalog: { get: vi.fn().mockResolvedValue({ code }) },
        codeReview: { scan },
      }
    );
    await waitForPage(() => expect(banner()).not.toBeNull());
    await click(buttonNamed('Review and trust…', banner()!));
    await waitForPage(() =>
      expect(
        document.querySelector("[data-testid='code-findings-file']")
          ?.textContent
      ).toBe(
        'mine/upperNetworkLine 4: Calls requests.get, which contacts example.com'
      )
    );

    expect(scan.mock.calls).toEqual([
      [
        [{ path: 'workspace/upper.py', text: code }],
        undefined,
        expect.any(AbortSignal),
      ],
    ]);
  });

  it("opens a dagboard whose widget's files another import changed locked, and the dialog shows them, changed first, with the bricks", async () => {
    const { computeStream, calls } = fakeComputeStream();
    const pkg = (subType: string, script: string) => ({
      manifest: {
        manifestVersion: 1 as const,
        name: `@acme/${subType.toLowerCase()}`,
        version: '1.0.0',
        license: 'MIT',
        repository: 'https://github.com/acme/widgets',
        script: 'widget.js',
        widget: {
          kind: 'visualization' as const,
          subType,
          icon: 'tabler:chart-line',
          inputs: [],
          outputs: [],
          settings: [],
        },
      },
      script,
    });
    const record = (name: string) => ({
      name,
      version: '1.0.0',
      sha256: 'a'.repeat(64),
      size: 100,
      source: 'theirs.zip',
      installed: '2026-10-20T12:00:00.000Z',
    });
    const list = vi.fn(
      async (): Promise<InstalledWidget[]> => [
        { record: record('@acme/bars'), pkg: pkg('Bars', 'bars()') },
        { record: record('@acme/gauge'), pkg: pkg('Gauge', 'theirs()') },
      ]
    );
    const changed = {
      ...SOURCE,
      changed: [],
      widgets: {
        Bars: 'b'.repeat(64),
        Gauge: 'c'.repeat(64),
        Gone: 'd'.repeat(64),
      },
      changedWidgets: ['Gauge'],
      // Its script, and not its widget.json
      changedWidgetFiles: ['widgets/Gauge/widget.js'],
    };
    const unchanged = {
      ...changed,
      changedWidgets: undefined,
      changedWidgetFiles: undefined,
    };
    const trust = vi.fn().mockResolvedValue(unchanged);
    await renderPage(
      { computeStream },
      {
        dagboard: fromOutside,
        snapshots: { get: vi.fn().mockResolvedValue({ results: [{ id: 2 }] }) },
        bundles: {
          source: vi
            .fn()
            .mockResolvedValueOnce(changed)
            .mockResolvedValue(unchanged),
          trust,
        },
        functionCatalog: {
          get: vi
            .fn()
            .mockResolvedValue({
              code: 'def handle(text):\n    return text\n',
            }),
        },
        installed: { list, remove: vi.fn() },
      }
    );
    await waitForPage(() => expect(banner()).not.toBeNull());
    expect(banner()!.textContent).toContain(
      'Another import has since changed the widget Gauge, which it uses'
    );
    // It shows its last results, and runs nothing
    await waitForPage(() =>
      expect(container.textContent).toContain('Upper case')
    );
    await waitForPage(
      () =>
        expect(document.getElementById('finished-computing')).not.toBeNull(),
      3000
    );
    expect(calls).toHaveLength(0);
    expect(refresh()!.disabled).toBe(true);
    expect(list).not.toHaveBeenCalled();

    await click(buttonNamed('Review and trust…', banner()!));
    await waitForPage(() =>
      expect(
        document.querySelector("[data-testid='trust-code']")?.textContent
      ).toBe('theirs()')
    );
    const files = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-testid='trust-files'] a"
      ),
    ].map((link) => link.textContent);
    expect(files).toEqual([
      expect.stringContaining('mine/upper'),
      'widgets/Gauge/widget.jschanged',
      'widgets/Bars/widget.js',
      'widgets/Bars/widget.json',
      'widgets/Gauge/widget.json',
      'widgets/Gone/',
    ]);
    await click(buttonNamed('Trust and keep'));
    expect(trust.mock.calls).toEqual([['prices']]);
    await waitForPage(() => expect(calls).toHaveLength(1));
    expect(banner()).toBeNull();
  });

  it("opens one as before when where it came from can't be read", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { computeStream, calls } = fakeComputeStream();
    await renderPage(
      { computeStream },
      {
        bundles: {
          source: vi
            .fn()
            .mockRejectedValue(new Response(null, { status: 503 })),
        },
      }
    );
    await waitForPage(() => expect(calls).toHaveLength(1));
    expect(banner()).toBeNull();
  });

  describe("a bundle's read-only preview", () => {
    const previewBanner = () =>
      document.querySelector<HTMLElement>("[data-testid='untrusted-banner']");

    const holdBundle = (bundles?: Pick<Bundles, 'openSandbox'>) =>
      act(() =>
        useUntrustedStore.getState().hold(
          {
            name: 'Shared',
            origin: { kind: 'folder', name: 'Shared' },
            bytes: new Uint8Array([1]),
            preview: {
              formatVersion: 2,
              readable: true,
              edition: 'single-user',
              build: '',
              backup: false,
              runtimes: [],
              dagboards: [
                {
                  id: 'prices',
                  searchMetadata: null,
                  snapshot: true,
                  exists: false,
                },
              ],
              functions: [{ id: 'mine/upper', exists: false }],
              data: [],
              settings: [],
              missingRuntimes: [],
              missingBricks: [],
            },
            untrusted: {
              dagboards: [
                {
                  id: 'prices',
                  dagboard: fromOutside,
                  searchMetadata: null,
                  // node 2's output picks the subdagboard
                  snapshot: { results: [{ id: 2 }] },
                },
              ],
              files: [
                {
                  path: 'bricks/upper.py',
                  kind: 'brick',
                  id: 'mine/upper',
                  text: 'def handle(text):\n    return text.upper()\n',
                },
              ],
              libraryBricks: [],
            },
          },
          bundles
        )
      );

    it('shows the dagboard with the results kept with it, where it came from, and runs nothing', async () => {
      holdBundle();
      const { computeStream, calls } = fakeComputeStream();
      await renderPage(
        { computeStream },
        { preview: true, slots: { dagboardToolbar: true } }
      );
      await waitForPage(() =>
        expect(container.textContent).toContain('Upper case')
      );

      expect(previewBanner()!.textContent).toContain(
        'prices is from the folder Shared. It shows its saved results'
      );
      await waitForPage(
        () =>
          expect(document.getElementById('finished-computing')).not.toBeNull(),
        3000
      );
      expect(calls).toHaveLength(0);
      expect(toolbar()).toBeNull();
      expect(refresh()!.disabled).toBe(true);
      expect(inputs().length).toBeGreaterThan(0);
      expect(inputs().every((input) => input.disabled)).toBe(true);
      // Nothing saves it: Save is out of reach, and the provider refuses to
      expect(buttonNamed('Save')).toBeUndefined();

      await click(buttonNamed('Review and trust…', previewBanner()!));
      expect(useUntrustedStore.getState().review).toEqual({
        dagboard: 'prices',
      });
    });

    it('Discard forgets the bundle, and leads home', async () => {
      holdBundle();
      const { computeStream } = fakeComputeStream();
      const { router } = await renderPage({ computeStream }, { preview: true });
      await waitForPage(() => expect(previewBanner()).not.toBeNull());

      await click(buttonNamed('Discard', previewBanner()!));
      expect(useUntrustedStore.getState().bundle).toBeNull();
      await waitForPage(() =>
        expect(container.textContent).toContain('Nothing to preview')
      );
      expect(router.state.location.pathname).toBe('/');
    });

    it("shows the bundle's own dagboard as its subdagboard, and never reads the workspace's of the same name", async () => {
      // node 2's kept result picks the subdagboard `other`, which the bundle has
      const picking = structuredClone(fromOutside);
      picking.dag!.nodes!['2']!.function!.outputs = [
        { name: '_target', spec: { dataType: { scalar: 'STRING' } } },
      ];
      const other = structuredClone(fromOutside);
      other.tabs![0]!.name = 'Bundled tab';
      const pick = (target: string) => ({
        results: [
          {
            id: 2,
            results: {
              items: [
                { name: '_target', value: { scalar: { string: target } } },
              ],
            },
          },
        ],
      });
      const hold = (target: string) =>
        act(() =>
          useUntrustedStore.getState().hold({
            name: 'Shared',
            origin: { kind: 'folder', name: 'Shared' },
            bytes: new Uint8Array([1]),
            preview: {} as never,
            untrusted: {
              dagboards: [
                {
                  id: 'prices',
                  dagboard: picking,
                  searchMetadata: null,
                  snapshot: pick(target),
                },
                {
                  id: 'other',
                  dagboard: other,
                  searchMetadata: null,
                  snapshot: null,
                },
              ],
              files: [],
              libraryBricks: [],
            },
          })
        );

      hold('local.mine/other');
      const { computeStream, calls } = fakeComputeStream();
      const { get } = await renderPage({ computeStream }, { preview: true });
      await waitForPage(() =>
        expect(container.textContent).toContain('Bundled tab')
      );
      expect(get.mock.calls).toEqual([
        [{ org: 'local', bucket: 'mine', id: 'prices' }],
      ]);
      expect(calls).toHaveLength(0);

      // One the bundle doesn't have isn't read from the workspace, though it has one of that name
      act(() => useUntrustedStore.getState().discard());
      hold('local.mine/missing');
      await waitForPage(() =>
        expect(container.textContent).toContain('Upper case')
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(container.textContent).not.toContain('Bundled tab');
      expect(get).toHaveBeenCalledTimes(1);
      expect(calls).toHaveLength(0);
    });

    it("says there's nothing to preview once the app has forgotten the bundle, as after a reload", async () => {
      const { computeStream, calls } = fakeComputeStream();
      await renderPage({ computeStream }, { preview: true });
      await waitForPage(() =>
        expect(container.textContent).toContain('Nothing to preview')
      );
      expect(calls).toHaveLength(0);
    });
  });

  describe("a bundle's preview in its sandbox", () => {
    // An outside widget package that shows text, as a sandbox lists it
    const OUTSIDE_TEXT: InstalledWidget = {
      record: {
        name: '@acme/outside-text',
        version: '1.0.0',
        sha256: 'a'.repeat(64),
        size: 100,
        source: 'prices.zip',
        installed: '2026-10-20T12:00:00.000Z',
      },
      pkg: {
        manifest: {
          manifestVersion: 1,
          name: '@acme/outside-text',
          version: '1.0.0',
          license: 'MIT',
          repository: 'https://github.com/acme/outside-text',
          script: 'widget.js',
          widget: {
            kind: 'visualization',
            subType: 'Outside Text',
            icon: 'tabler:typography',
            inputs: [{ name: '', type: 'str', container: 'scalar' }],
            outputs: [],
            settings: [],
            layout: { col: 0, row: 0, w: 6, h: 2 },
          },
        },
        script: 'widget()',
      },
    };

    const sandboxBanner = () =>
      document.querySelector<HTMLElement>("[data-testid='sandbox-banner']");
    const previewBanner = () =>
      document.querySelector<HTMLElement>("[data-testid='untrusted-banner']");

    // A sandbox whose ports are fakes: its own computeStream and brick list
    const fakeSandbox = () => {
      const stream = fakeComputeStream();
      const list = vi.fn(async () => ({ items: {} }));
      const ports = fakeBackend({
        dagCompute: { computeStream: stream.computeStream },
        functionCatalog: { list },
        snapshots: { get: async () => null },
      });
      const sandbox: Sandbox = {
        dagCompute: ports.dagCompute,
        functionCatalog: ports.functionCatalog,
        dagboardRepository: ports.dagboardRepository,
        snapshots: ports.snapshots!,
        close: vi.fn(async () => undefined),
      };
      return { sandbox, calls: stream.calls, list };
    };

    // The source as Import from a repo or folder holds it for its preview, opening its sandbox with `openSandbox`
    const holdBundle = (
      openSandbox: Bundles['openSandbox'],
      dagboard: DagboardJson = fromOutside
    ) =>
      act(() =>
        useUntrustedStore.getState().hold(
          {
            name: 'Shared',
            origin: { kind: 'folder', name: 'Shared' },
            bytes: new Uint8Array([1]),
            preview: {
              formatVersion: 2,
              readable: true,
              edition: 'single-user',
              build: '',
              backup: false,
              runtimes: [],
              dagboards: [
                {
                  id: 'prices',
                  searchMetadata: null,
                  snapshot: true,
                  exists: false,
                },
              ],
              functions: [{ id: 'mine/upper', exists: false }],
              data: [],
              settings: [],
              missingRuntimes: [],
              missingBricks: [],
            },
            untrusted: {
              dagboards: [
                {
                  id: 'prices',
                  dagboard,
                  searchMetadata: null,
                  snapshot: { results: [{ id: 2 }] },
                },
              ],
              files: [],
              libraryBricks: [],
            },
          },
          { openSandbox }
        )
      );

    it("runs the dagboard as it opens, on the sandbox's ports alone, under a banner that asks nothing first", async () => {
      const { sandbox, calls, list } = fakeSandbox();
      const openSandbox = vi.fn(async () => sandbox);
      holdBundle(openSandbox);
      const workspace = fakeComputeStream();
      await renderPage(
        { computeStream: workspace.computeStream },
        { preview: true }
      );

      await waitForPage(() => expect(calls).toHaveLength(1));
      expect(openSandbox).toHaveBeenCalledExactlyOnceWith(new Uint8Array([1]));
      act(() => {
        calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
        calls[0]!.end();
      });
      await waitForPage(
        () =>
          expect(document.getElementById('finished-computing')).not.toBeNull(),
        3000
      );

      // The workspace's ports computed nothing, and the sandbox's listed its bricks
      expect(workspace.calls).toHaveLength(0);
      expect(list).toHaveBeenCalled();
      expect(previewBanner()).toBeNull();
      expect(sandboxBanner()!.textContent).toContain(
        'prices is from the folder Shared.'
      );
      expect(sandboxBanner()!.textContent).toContain('in a sandbox');
      expect(refresh()!.disabled).toBe(false);
      expect(inputs().length).toBeGreaterThan(0);
      expect(inputs().some((input) => !input.disabled)).toBe(true);
      expect(buttonNamed('Save')).toBeUndefined();

      await click(buttonNamed('View code', sandboxBanner()!));
      expect(useUntrustedStore.getState().review).toEqual({
        dagboard: 'prices',
      });
      act(() => useUntrustedStore.getState().closeReview());
      await click(buttonNamed('Save a copy…', sandboxBanner()!));
      expect(useUntrustedStore.getState().review).toEqual({
        dagboard: 'prices',
      });
    });

    it('runs nothing while the sandbox opens, and then runs', async () => {
      const { sandbox, calls } = fakeSandbox();
      let opened = (_: Sandbox) => {};
      holdBundle(
        () =>
          new Promise<Sandbox>((resolve) => {
            opened = resolve;
          })
      );
      await renderPage(
        { computeStream: fakeComputeStream().computeStream },
        {
          preview: true,
        }
      );
      await waitForPage(() =>
        expect(
          document.querySelector("[data-testid='sandbox-opening']")
        ).not.toBeNull()
      );
      expect(refresh()!.disabled).toBe(true);
      expect(calls).toHaveLength(0);

      await act(async () => opened(sandbox));

      await waitForPage(() => expect(calls).toHaveLength(1));
      expect(sandboxBanner()).not.toBeNull();
    });

    it("draws the outside widgets its bundle carries, from the sandbox's packages", async () => {
      // Its output panel's widget is an outside widget's
      const dagboard = structuredClone(fromOutside);
      dagboard.tabs![0]!.outputPanels![0]!.visualizationWidgets![0]!.widget!.widgetSubtype =
        'Outside Text';
      const list = vi.fn(
        async (): Promise<InstalledWidget[]> => [OUTSIDE_TEXT]
      );
      const { sandbox, calls } = fakeSandbox();
      let opened = (_: Sandbox) => {};
      holdBundle(
        () =>
          new Promise<Sandbox>((resolve) => {
            opened = resolve;
          }),
        dagboard
      );
      await renderPage(
        { computeStream: fakeComputeStream().computeStream },
        { preview: true, slots: { widgetFrame: '/widget-frame.html' } }
      );
      // The workspace has no such widget
      await waitForPage(() =>
        expect(document.body.textContent).toContain(
          "This brick isn't available here."
        )
      );

      await act(async () =>
        opened({
          ...sandbox,
          widgets: { list, remove: vi.fn() },
        })
      );

      // Its widget's value, so it draws
      await waitForPage(() => expect(calls).toHaveLength(1));
      act(() => {
        calls[0]!.send(
          { computationUuid: 'c-1' },
          {
            results: {
              id: 3,
              inputs: {
                items: [{ name: '', value: { scalar: { string: 'UPPER' } } }],
              },
            },
          }
        );
        calls[0]!.end();
      });
      await waitForPage(() =>
        expect(
          document.querySelector("[data-widget-frame='Outside Text'] iframe")
        ).not.toBeNull()
      );
      expect(document.body.textContent).not.toContain(
        "This brick isn't available here."
      );
      expect(list).toHaveBeenCalledOnce();
    });

    it("says why the sandbox couldn't open, and runs nothing", async () => {
      holdBundle(async () => {
        throw new Error('the bundle is broken');
      });
      const workspace = fakeComputeStream();
      await renderPage(
        { computeStream: workspace.computeStream },
        { preview: true }
      );
      await waitForPage(() =>
        expect(
          document.querySelector("[data-testid='sandbox-failed']")?.textContent
        ).toContain('the bundle is broken')
      );
      expect(previewBanner()).not.toBeNull();
      expect(refresh()!.disabled).toBe(true);
      expect(workspace.calls).toHaveLength(0);
    });

    it('Discard closes the sandbox, and so does holding another bundle', async () => {
      const first = fakeSandbox();
      holdBundle(async () => first.sandbox);
      const { computeStream } = fakeComputeStream();
      await renderPage({ computeStream }, { preview: true });
      await waitForPage(() => expect(sandboxBanner()).not.toBeNull());

      const second = fakeSandbox();
      holdBundle(async () => second.sandbox);
      expect(first.sandbox.close).toHaveBeenCalledOnce();
      await waitForPage(() =>
        expect(useUntrustedStore.getState().sandbox).toMatchObject({
          state: 'open',
        })
      );

      await click(buttonNamed('Discard', sandboxBanner()!));
      expect(second.sandbox.close).toHaveBeenCalledOnce();
      expect(useUntrustedStore.getState()).toMatchObject({
        bundle: null,
        sandbox: { state: 'none' },
      });
    });

    it('closes a sandbox that opens once its bundle is discarded', async () => {
      const { sandbox } = fakeSandbox();
      let opened = (_: Sandbox) => {};
      holdBundle(
        () =>
          new Promise<Sandbox>((resolve) => {
            opened = resolve;
          })
      );
      act(() => useUntrustedStore.getState().discard());
      await act(async () => opened(sandbox));
      expect(sandbox.close).toHaveBeenCalledOnce();
      expect(useUntrustedStore.getState().sandbox).toEqual({ state: 'none' });
    });
  });
});
