// @vitest-environment jsdom
// The run details' Delete for a wire: the graph editor's, unlocked, for the edge that was
// clicked, which a tap or a click deletes, and the focus it leaves in the graph.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InspectPanel from './InspectPanel.tsx';
import { MAX_LIST } from './inspect-values.ts';

// The dagboard's state, which the panel reads through its context
const dagboard = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));
vi.mock('../../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector(dagboard.state),
}));
// A brick's code, from the catalogue, shown as text where Monaco, which needs a browser, would show it
const brickCode = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('../../../functions/hooks/useFunctionInfo.ts', () => ({
  default: () => ({ data: { code: 'def handle(x):\n    return x' }, isError: false }),
}));
vi.mock('./inspect/CodeView.tsx', () => ({
  default: ({ code }: { code: string }) => <pre data-testid="code-view">{code}</pre>,
}));
vi.mock('../../hooks/useBrickCode.ts', async (original) => ({
  ...(await original<typeof import('../../hooks/useBrickCode.ts')>()),
  useOpenBrickCode: () => brickCode.open,
}));
// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const NODE: NodeType = {
  type: 'function',
  functionId: 'acme.fns/f',
  inputs: [],
  outputs: [],
  settings: [],
};
const EDGES: Edge[] = [
  { sourceNodeId: 1, sourceVariableName: 'o0', targetNodeId: 2, targetVariableName: 'i0' },
  { sourceNodeId: 1, sourceVariableName: 'o1', targetNodeId: 2, targetVariableName: 'i1' },
];

addLanguage('de', async () => ({ catalog: de }));

let container: HTMLDivElement;
let root: Root;
const inspect = vi.fn();
const removeEdge = vi.fn();

beforeEach(() => {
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
  dagboard.state = {
    nodesById: { 1: NODE, 2: NODE },
    edges: EDGES,
    nodeRunStates: {},
    resultsByNodeId: {},
    valuesByNodeId: {},
    nodeRunMs: {},
    nodeRunAt: {},
    run: null,
    inspected: {
      sourceNodeId: 1,
      targetNodeId: 2,
      edge: { sourceVariableName: 'o1', targetVariableName: 'i1' },
    },
    wiresEditable: true,
    inspect,
    removeEdge,
    readNodes: vi.fn(),
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  inspect.mockReset();
  removeEdge.mockReset();
  brickCode.open.mockReset();
});

function render() {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <InspectPanel />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const wireOf = (edge: Edge) =>
  `${edge.sourceNodeId}:${edge.sourceVariableName}>${edge.targetNodeId}:${edge.targetVariableName}`;

const deleteWire = () =>
  document.querySelector<HTMLButtonElement>("[data-tour='inspect-delete-wire']");

describe("the run details' Delete for a wire", () => {
  it('deletes the wire that was clicked, by a tap or a click, and closes', () => {
    render();
    const button = deleteWire()!;
    expect(button.getAttribute('aria-label')).toBe('Delete the wire f o1 → f i1');
    expect(button.textContent).toBe('Delete');
    act(() => button.click());
    expect(removeEdge).toHaveBeenCalledExactlyOnceWith(EDGES[1]);
    expect(inspect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('keeps the focus in the graph: the next wire, else the one before, else its source box', () => {
    // The graph's boxes and wires, whose element goes with its edge
    const graph = document.createElement('div');
    graph.setAttribute('data-tour', 'graph-view-pane');
    graph.innerHTML =
      '<div data-box-id="1" tabindex="0"></div><div data-box-id="2" tabindex="-1"></div>' +
      '<svg><g data-wire-id="1:o0>2:i0" tabindex="0"></g>' +
      '<g data-wire-id="1:o1>2:i1" tabindex="-1"></g><g data-wire-id="1:o2>2:i2" tabindex="-1"></g></svg>';
    document.body.appendChild(graph);
    removeEdge.mockImplementation((gone: Edge) => {
      graph.querySelector(`[data-wire-id="${wireOf(gone)}"]`)!.remove();
      dagboard.state.edges = (dagboard.state.edges as Edge[]).filter((e) => e !== gone);
    });
    const wire = (id: string) =>
      [...graph.querySelectorAll<SVGGElement>('[data-wire-id]')].find(
        (element) => element.dataset.wireId === id
      );
    const remove = (gone: Edge) => {
      dagboard.state.inspected = {
        sourceNodeId: gone.sourceNodeId,
        targetNodeId: gone.targetNodeId,
        edge: gone,
      };
      // The panel, which is memoized, shows the wire anew
      act(() => root.unmount());
      root = createRoot(container);
      render();
      const button = deleteWire()!;
      act(() => button.focus());
      act(() => button.click());
      expect(removeEdge).toHaveBeenLastCalledWith(gone);
    };
    const third = {
      sourceNodeId: 1,
      sourceVariableName: 'o2',
      targetNodeId: 2,
      targetVariableName: 'i2',
    };
    dagboard.state.edges = [...EDGES, third];

    try {
      remove(EDGES[1]!);
      expect(document.activeElement).toBe(wire('1:o2>2:i2'));
      // The last wire's goes to the one before it
      remove(third);
      expect(document.activeElement).toBe(wire('1:o0>2:i0'));
      // With no wire left, to the deleted wire's source box
      remove(EDGES[0]!);
      expect(document.activeElement).toBe(graph.querySelector('[data-box-id="1"]'));
    } finally {
      graph.remove();
    }
  });

  it('is offered only by the unlocked editor, for a wire whose edge is still there', () => {
    dagboard.state.wiresEditable = false;
    render();
    expect(document.querySelector("[data-tour='dagboard-inspect-panel']")).not.toBeNull();
    expect(deleteWire()).toBeNull();

    dagboard.state = { ...dagboard.state, wiresEditable: true, edges: [EDGES[0]] };
    render();
    expect(deleteWire()).toBeNull();

    // The runtime graph's wire, which names no edge
    dagboard.state = {
      ...dagboard.state,
      edges: EDGES,
      inspected: { sourceNodeId: 1, targetNodeId: 2 },
    };
    render();
    expect(deleteWire()).toBeNull();
  });

  it("isn't offered for a box", () => {
    dagboard.state.inspected = { nodeId: 1 };
    render();
    expect(deleteWire()).toBeNull();
  });
});

// A box with one unnamed dataframe output of `rows` rows, as a brick's only output is
describe("the run details' table pages", () => {
  const OUT: NodeType = {
    ...NODE,
    outputs: [{ name: '', container: 'dataframe', type: 'unknown' }] as NodeType['outputs'],
  };
  const results = (rows: number) => ({
    values: [
      {
        name: '',
        container: 'dataframe',
        type: 'unknown',
        value: [
          {
            name: 'n',
            type: 'int',
            values: Array.from({ length: rows }, (_, i) => i),
          },
        ],
      },
    ],
  });
  // Re-renders: the panel is memo, so a new prop makes it read the changed state
  let renders = 0;
  const rerender = () =>
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <InspectPanel {...({ 'data-render': ++renders } as object)} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
  const rowsText = () =>
    [...document.querySelectorAll('p, span')]
      .map((el) => el.textContent ?? '')
      .find((text) => /^Rows /.test(text));
  const pageButton = (page: number) =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === String(page)
    );

  it('opens at the first page for another box, and at a page there is after a rerun', () => {
    dagboard.state = {
      ...dagboard.state,
      nodesById: { 1: OUT, 2: OUT },
      resultsByNodeId: { 1: results(500), 2: results(60) },
      inspected: { nodeId: 1 },
    };
    rerender();
    expect(rowsText()).toBe('Rows 1–50 of 500');
    act(() => pageButton(10)!.click());
    expect(rowsText()).toBe('Rows 451–500 of 500');

    // Another box, whose sole output also has no name
    dagboard.state = { ...dagboard.state, inspected: { nodeId: 2 } };
    rerender();
    expect(rowsText()).toBe('Rows 1–50 of 60');

    // Back, at page 10 again, then a rerun with fewer rows
    dagboard.state = { ...dagboard.state, inspected: { nodeId: 1 } };
    rerender();
    act(() => pageButton(10)!.click());
    expect(rowsText()).toBe('Rows 451–500 of 500');
    dagboard.state = {
      ...dagboard.state,
      resultsByNodeId: { ...(dagboard.state.resultsByNodeId as object), 1: results(120) },
    };
    rerender();
    expect(rowsText()).toBe('Rows 1–50 of 120');
  });

  it("is a navigation region named by the table, whose arrows say which page they go to", () => {
    dagboard.state = {
      ...dagboard.state,
      nodesById: { 1: OUT, 2: OUT },
      resultsByNodeId: { 1: results(500) },
      inspected: { nodeId: 1 },
    };
    rerender();
    // The table's field is remade for each page, and its pager with it
    const pager = () => document.querySelector('[role="navigation"]')!;
    expect(pager().getAttribute('aria-label')).toBe('Pages of Value');
    const named = (name: string) =>
      pager().querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
    expect(named('Previous page')!.disabled).toBe(true);
    expect(named('Next page')!.disabled).toBe(false);
    // Every button of the pager has a name: an arrow's, or its page's number
    const buttons = [...pager().querySelectorAll('button')];
    expect(
      buttons.filter(
        (button) => !button.getAttribute('aria-label') && !button.textContent
      )
    ).toEqual([]);
    expect(pageButton(1)!.getAttribute('aria-current')).toBe('page');
    act(() => named('Next page')!.click());
    expect(rowsText()).toBe('Rows 51–100 of 500');
    expect(named('Previous page')!.disabled).toBe(false);
  });
});

describe("the run details' long list", () => {
  beforeEach(() => {
    // The list's field measures itself
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  it('shows the first values of a long list and says it is cut short', () => {
    const values = Array.from({ length: 20_000 }, (_, i) => i + 0.5);
    const node = {
      ...NODE,
      outputs: [{ name: 'prices', container: 'array', type: 'float' }],
    } as NodeType;
    dagboard.state = {
      ...dagboard.state,
      nodesById: { 1: node, 2: node },
      nodeRunStates: { 1: 'done' },
      resultsByNodeId: {
        1: { values: [{ name: 'prices', container: 'array', type: 'float', value: values }] },
      },
      inspected: { nodeId: 1 },
    };
    render();
    const value = document.querySelector("[data-tour='inspect-value']")!;
    const pills = [...value.querySelectorAll('.mantine-Pill-label')].map((pill) => pill.textContent);
    expect(pills).toEqual(values.slice(0, MAX_LIST).map(String));
    expect(value.textContent).toContain('Cut short: download it for the whole value.');
  });
});

// The wire's source's state follows its name, in the case its language writes it there
describe("the run details' line on a wire's source", () => {
  const sourceLine = () =>
    [...document.querySelectorAll('p')]
      .map((el) => el.textContent ?? '')
      .find((text) => /^(Its source|Seine Quelle), /.test(text));

  afterEach(() => chooseLocale(ENGLISH));

  it('says its state in lowercase in English', () => {
    dagboard.state.nodeRunStates = { 1: 'queued' };
    render();
    expect(sourceLine()).toBe('Its source, f: queued, waiting for its inputs');
  });

  it("keeps German's nouns capitalised", async () => {
    await chooseLocale({ ...ENGLISH, language: 'de' });
    dagboard.state.nodeRunStates = { 1: 'queued' };
    render();
    expect(sourceLine()).toBe('Seine Quelle, f: in der Warteschlange, wartet auf seine Eingaben');
  });
});

// What a screen reader has: a non-modal dialog, named by its title, and a heading per section
describe("the run details' structure", () => {
  const dialog = () => document.querySelector('[role="dialog"]')!;
  const headings = () =>
    [...dialog().querySelectorAll('h1, h2, h3, h4, h5, h6')].map(
      (heading) => `${heading.tagName} ${heading.textContent}`
    );
  // Mantine sets the dialog's attributes again as it draws, and the panel takes them off
  const settle = () => act(async () => {});

  it("is a non-modal dialog, named by its title and with no description, as the page around it stays in use", async () => {
    dagboard.state.inspected = { nodeId: 1 };
    render();
    await settle();
    expect(dialog().getAttribute('aria-labelledby')).toBeTruthy();
    expect(dialog().hasAttribute('aria-modal')).toBe(false);
    expect(dialog().hasAttribute('aria-describedby')).toBe(false);

    // and stays one when it shows a wire
    dagboard.state.inspected = {
      sourceNodeId: 1,
      targetNodeId: 2,
      edge: { sourceVariableName: 'o1', targetVariableName: 'i1' },
    };
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <InspectPanel {...({ 'data-render': 1 } as object)} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    await settle();
    expect(dialog().hasAttribute('aria-modal')).toBe(false);
    expect(dialog().hasAttribute('aria-describedby')).toBe(false);
  });

  it("has one heading for its title, one under it for each section, and one under that for each value", async () => {
    dagboard.state = {
      ...dagboard.state,
      nodesById: {
        1: {
          ...NODE,
          inputs: [{ name: 'x', container: 'scalar', type: 'int' }],
          outputs: [{ name: 'y', container: 'scalar', type: 'int' }],
        } as NodeType,
      },
      nodeRunStates: { 1: 'done' },
      resultsByNodeId: {
        1: {
          values: [{ name: 'y', container: 'scalar', type: 'int', value: 2 }],
          logs: [{ message: 'hello', type: 'STDOUT' }],
        },
      },
      valuesByNodeId: {
        1: { values: [{ name: 'x', container: 'scalar', type: 'int', value: 1 }] },
      },
      inspected: { nodeId: 1 },
    };
    render();
    await settle();
    expect(headings()).toEqual([
      'H2 fLogic Brick',
      'H3 Code',
      'H3 Last run',
      'H3 Logs',
      'H3 Outputs',
      'H4 y int',
      'H3 Inputs',
      'H4 x int',
    ]);
    expect(document.querySelector('h2')!.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  });
});

describe("the run details' code of a brick", () => {
  const settle = () => act(async () => {});
  const codeSection = () =>
    [...document.querySelectorAll<HTMLElement>("[data-tour='inspect-section']")].find(
      (section) => section.querySelector('h3')?.textContent === 'Code'
    );

  it("shows a brick's code first, read-only, with what opens it in the code editor, with the node's inputs", async () => {
    dagboard.state = { ...dagboard.state, inspected: { nodeId: 1 } };
    render();
    await settle();
    const sections = [
      ...document.querySelectorAll("[data-tour='inspect-section'] h3"),
    ].map((heading) => heading.textContent);
    expect(sections[0]).toBe('Code');
    expect(codeSection()!.querySelector("[data-testid='code-view']")!.textContent).toBe(
      'def handle(x):\n    return x'
    );
    const open = codeSection()!.querySelector<HTMLButtonElement>(
      "[data-testid='inspect-open-code']"
    )!;
    expect(open.textContent).toBe('Open in the code editor');
    act(() => open.click());
    expect(brickCode.open).toHaveBeenCalledExactlyOnceWith(NODE, 1);
  });

  it("shows no code for a widget's box, which has none", async () => {
    dagboard.state = {
      ...dagboard.state,
      nodesById: {
        1: { type: 'vizWidget', subType: 'chart', inputs: [], outputs: [], settings: [] } as unknown as NodeType,
      },
      inspected: { nodeId: 1 },
    };
    render();
    await settle();
    expect(codeSection()).toBeUndefined();
    expect(document.querySelector("[data-testid='inspect-open-code']")).toBeNull();
  });
});
