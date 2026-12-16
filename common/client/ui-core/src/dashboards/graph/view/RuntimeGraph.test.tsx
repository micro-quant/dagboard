// @vitest-environment jsdom
// The read-only graph on our own view, as React Flow's draws it: the boxes
// where runtimePositions puts them, with their run states, the wires from slot to slot, or box to
// box when compact, the clicks' run details and linked selection, Show in graph, and the minimap
// only in the expanded graph.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import type { Scope } from '../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../core/tenant/TenantProvider.tsx';
import { RUN_STATE_LABELS } from '../../components/run/run-utils.ts';
import type { NodeRunState } from '../../providers/DagboardProvider/utils/runProgress.ts';
import { runtimePositions } from '../graph-model.ts';
import { useLinkedSelection } from '../linked-selection.ts';
import { runtimeBoxSize, slotRowMiddle } from '../runtime-box.ts';
import { useShownInGraph } from '../show-in-graph.ts';
import { SPLIT_OFFERED } from '../useDagboardView.ts';
import { boundsOf, viewportForBounds, type Viewport } from './geometry.ts';
import { MINIMAP_KEY } from './Minimap.tsx';
import RuntimeGraph from './RuntimeGraph.tsx';
import { sourceAnchor, targetAnchor, wirePath } from './wires.ts';

// The dagboard's state, which the graph reads through its context
const dagboard = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));

// The bricks' metadata, which the catalogue lists: none, unless a test sets it
const catalog = vi.hoisted(() => ({
  items: undefined as
    | Record<
        string,
        {
          kind?: string;
          runtimeEnvId?: { org: string; bucket: string; name: string };
        }
      >
    | undefined,
}));

// The catalogue's runtimes: none, unless a test sets them
const languages = vi.hoisted(() => ({
  runtimes: [] as { id: { org: string; bucket: string; name: string }; language?: string }[],
}));
vi.mock('../../../functions/hooks/useRuntimes.ts', () => ({
  default: () => ({ data: languages.runtimes }),
}));
vi.mock('../../hooks/useAllFunctions.ts', () => ({
  default: () => ({
    data: catalog.items && { items: catalog.items },
  }),
}));
vi.mock('../../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector(dagboard.state),
}));
// The toolbar shows above the graph, so the run status is on it
vi.mock('../../toolbar/useIsToolbarShown.ts', () => ({
  useIsToolbarShown: () => true,
}));
vi.mock('../../hooks/useDashboardContextMenu.tsx', () => ({
  default: () => () => undefined,
}));
vi.mock('../../hooks/useWidgetContextMenu.tsx', () => ({
  default: () => () => undefined,
}));
vi.mock('../../components/run/InspectPanel.tsx', () => ({
  INSPECT_PANEL_WIDTH: 620,
  default: () => <aside aria-label="Run details" />,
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

const SCOPE: Scope = {
  org: ROOT_ORG,
  rootOrg: ROOT_ORG,
  privateBucket: PRIVATE_BUCKET,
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

const PANE = { width: 800, height: 500 };

function slot(name: string): NamedVariable {
  return { name, type: 'int', container: 'scalar' } as NamedVariable;
}

// A function node with inputs i0, i1, ... and outputs o0, o1, ...
function fnNode(inputs: number, outputs: number): NodeType {
  return {
    type: 'function',
    functionId: 'acme.fns/f',
    inputs: Array.from({ length: inputs }, (_, i) => slot(`i${i}`)),
    outputs: Array.from({ length: outputs }, (_, i) => slot(`o${i}`)),
    settings: [],
  };
}

function edge(
  sourceNodeId: number,
  sourceVariableName: string,
  targetNodeId: number,
  targetVariableName: string
): Edge {
  return { sourceNodeId, sourceVariableName, targetNodeId, targetVariableName };
}

// 1 feeds 3 twice, from each of its outputs, and 2 feeds 3's second input
const NODES: Record<number, NodeType> = {
  1: fnNode(0, 2),
  2: fnNode(0, 1),
  3: fnNode(3, 1),
};
const EDGES: Edge[] = [
  edge(1, 'o0', 3, 'i0'),
  edge(1, 'o1', 3, 'i2'),
  edge(2, 'o0', 3, 'i1'),
];
const RUN_STATES: Record<number, NodeRunState> = {
  1: 'done',
  2: 'failed',
  3: 'running',
};

let container: HTMLDivElement;
let root: Root;
let reducedMotion: boolean;
let wide: boolean;
const inspect = vi.fn();
const readNodes = vi.fn();

beforeEach(() => {
  reducedMotion = false;
  wide = false;
  window.matchMedia = vi.fn((query: string) => ({
    matches:
      (query === SPLIT_OFFERED && wide) ||
      (query === '(prefers-reduced-motion: reduce)' && reducedMotion),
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
  // The pane's size, which jsdom doesn't lay out
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return this.dataset.tour === 'graph-view-pane'
        ? ({ ...PANE, left: 0, top: 0, right: PANE.width, bottom: PANE.height, x: 0, y: 0 } as DOMRect)
        : ({ width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect);
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  dagboard.state = {
    nodesById: NODES,
    edges: EDGES,
    valuesByNodeId: {},
    nodeRunStates: RUN_STATES,
    inspected: null,
    isRootDagboard: true,
    inspect,
    readNodes,
  };
  useShownInGraph.setState({ request: undefined, selected: undefined });
  useLinkedSelection.setState({
    linked: false,
    nodeId: undefined,
    from: undefined,
    count: 0,
  });
  useLayoutStore.setState({ dashboardGraphShown: false, dashboardSplit: true });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  inspect.mockReset();
  readNodes.mockReset();
  catalog.items = undefined;
  languages.runtimes = [];
  localStorage.removeItem(MINIMAP_KEY);
});

function render(props: { compact?: boolean; band?: boolean } = {}) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <TenantProvider scope={SCOPE}>
            <RuntimeGraph readOnly {...props} />
          </TenantProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const pane = () =>
  container.querySelector<HTMLElement>("[data-tour='graph-view-pane']")!;
const layer = () => pane().firstElementChild as HTMLElement;
const box = (id: number) =>
  container.querySelector<HTMLElement>(`[data-box-id='${id}']`)!;
const wires = () =>
  [...container.querySelectorAll<SVGGElement>('[data-wire-id]')].map((wire) => ({
    id: wire.dataset.wireId,
    path: wire.querySelector('path')!.getAttribute('d')!.replace(/\s+/g, ' '),
    state: wire.querySelector('path')!.dataset.wireState,
  }));

/** The layer's transform, as the viewport it draws */
function shown(): Viewport {
  const match =
    /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(
      layer().style.transform
    );
  expect(match).not.toBeNull();
  return { x: Number(match![1]), y: Number(match![2]), zoom: Number(match![3]) };
}

/** Where runtimePositions puts each box, with its size */
function rects(compact: boolean) {
  const positions = runtimePositions(NODES, EDGES, (node) =>
    runtimeBoxSize(node, compact)
  );
  return Object.fromEntries(
    Object.keys(NODES).map((id) => [
      id,
      { ...positions[Number(id)]!, ...runtimeBoxSize(NODES[Number(id)]!, compact) },
    ])
  );
}

describe('the read-only graph on our own view', () => {
  it('draws each box where React Flow did, with its run state', () => {
    render();
    const expected = rects(false);
    for (const id of [1, 2, 3]) {
      const place = box(id).parentElement!;
      expect(place.style.left).toBe(`${expected[id]!.x}px`);
      expect(place.style.top).toBe(`${expected[id]!.y}px`);
      expect(box(id).dataset.runState).toBe(RUN_STATES[id]);
      expect(
        box(id).getAttribute('aria-label')!.endsWith(RUN_STATE_LABELS[RUN_STATES[id]!])
      ).toBe(true);
    }
    expect(container.querySelector("[data-graph-view='own']")).not.toBeNull();
    expect(readNodes).toHaveBeenCalled();
    // The run details' panel, which the band has below it instead
    expect(container.querySelector("[aria-label='Run details']")).not.toBeNull();
  });

  it("draws each edge's wire from its output's row to its input's, in its source's state", () => {
    render();
    const r = rects(false);
    const path = (from: string, row: number, to: string, inputRow: number) =>
      wirePath(
        sourceAnchor(r[from]!, slotRowMiddle(row)),
        targetAnchor(r[to]!, slotRowMiddle(inputRow))
      ).replace(/\s+/g, ' ');
    expect(wires()).toEqual([
      { id: '0', path: path('1', 0, '3', 0), state: 'done' },
      { id: '1', path: path('1', 1, '3', 2), state: 'done' },
      { id: '2', path: path('2', 0, '3', 1), state: 'failed' },
    ]);
  });

  it('draws one wire, box to box, for each pair of boxes, compact', () => {
    render({ compact: true });
    const r = rects(true);
    const path = (from: string, to: string) =>
      wirePath(
        sourceAnchor(r[from]!, r[from]!.height / 2),
        targetAnchor(r[to]!, r[to]!.height / 2)
      ).replace(/\s+/g, ' ');
    expect(wires()).toEqual([
      { id: '1-3', path: path('1', '3'), state: 'done' },
      { id: '2-3', path: path('2', '3'), state: 'failed' },
    ]);
    // The compact graph's one control, in the zoom bar
    const toggle = container.querySelector<HTMLButtonElement>(
      "[data-tour='graph-view-controls'] [data-tour='dagboard-graph-kinds-toggle']"
    );
    expect(toggle?.getAttribute('aria-label')).toBe('Box colors');
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
  });

  it("tints a Link Brick's compact box violet, apart from a Logic Brick's green, from its brick's metadata", () => {
    dagboard.state.nodesById = {
      ...NODES,
      2: { ...fnNode(0, 1), functionId: 'acme.fns/link' } as NodeType,
    };
    catalog.items = { 'acme.fns/f': {}, 'acme.fns/link': { kind: 'link' } };
    render({ compact: true });
    const tint = (id: number) => box(id).style.backgroundImage;
    expect(tint(1)).toContain('var(--mq-logic-brick-color, currentColor)');
    expect(tint(2)).toContain('var(--mq-link-brick-color, currentColor)');
    expect(box(2).getAttribute('aria-label')).toMatch(/, Link Brick,/);
    expect(
      [
        ...container.querySelectorAll("[data-tour='dagboard-graph-kinds'] li"),
      ].map((item) => item.textContent)
    ).toEqual(['input', 'Link Brick', 'Logic Brick', 'chart']);
  });

  it("badges each brick's box with its language where the catalogue has two, and in the compact box's label", () => {
    const runtime = (name: string) => ({ org: 'acme', bucket: 'runtimes', name });
    dagboard.state.nodesById = {
      ...NODES,
      2: { ...fnNode(0, 1), functionId: 'acme.fns/r' } as NodeType,
    };
    catalog.items = {
      'acme.fns/f': { runtimeEnvId: runtime('pyodide') },
      'acme.fns/r': { runtimeEnvId: runtime('webr') },
    };
    const badges = () =>
      [1, 2, 3].map(
        (id) =>
          box(id).querySelector("[data-testid='brick-language']")?.textContent
      );
    // One language: no badge
    languages.runtimes = [{ id: runtime('pyodide'), language: 'python' }];
    render();
    expect(badges()).toEqual([undefined, undefined, undefined]);
    languages.runtimes = [
      { id: runtime('pyodide'), language: 'python' },
      { id: runtime('webr'), language: 'r' },
    ];
    render();
    expect(badges()).toEqual(['Python', 'R', 'Python']);
    render({ compact: true });
    expect(box(2).getAttribute('aria-description')).toBe(
      'in R, Shows its code and its run'
    );
  });

  it("tints every brick's compact box green, and lists no Link Brick, without the bricks' metadata", () => {
    render({ compact: true });
    for (const id of [1, 2, 3]) {
      expect(box(id).style.backgroundImage).toContain(
        'var(--mq-logic-brick-color, currentColor)'
      );
    }
    expect(
      [
        ...container.querySelectorAll("[data-tour='dagboard-graph-kinds'] li"),
      ].map((item) => item.textContent)
    ).toEqual(['input', 'Logic Brick', 'chart']);
  });

  it("fits the graph as it opens, as React Flow's fitView does", () => {
    render();
    const fit = viewportForBounds(
      boundsOf(Object.values(rects(false))),
      PANE.width,
      PANE.height
    );
    expect(shown().x).toBeCloseTo(fit.x, 6);
    expect(shown().y).toBeCloseTo(fit.y, 6);
    expect(shown().zoom).toBeCloseTo(fit.zoom, 6);
  });

  it("opens a box's run details on a click, and a wire's, with its slots", () => {
    render();
    act(() => box(3).click());
    expect(inspect).toHaveBeenLastCalledWith({ nodeId: 3 });
    act(() =>
      container
        .querySelector('[data-wire-id="2"]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    expect(inspect).toHaveBeenLastCalledWith({
      sourceNodeId: 2,
      targetNodeId: 3,
      edge: { sourceVariableName: 'o0', targetVariableName: 'i1' },
    });
  });

  it("opens a compact wire's run details with no slot, since it stands for every edge of its pair", () => {
    render({ compact: true });
    act(() =>
      container
        .querySelector('[data-wire-id="1-3"]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    expect(inspect).toHaveBeenLastCalledWith({
      sourceNodeId: 1,
      targetNodeId: 3,
    });
  });

  it("links a box's selection to its panel in the split, and a click on the pane clears it", () => {
    useLinkedSelection.setState({ linked: true });
    render({ band: true });
    // The band's run details are the dagboard's
    expect(container.querySelector("[aria-label='Run details']")).toBeNull();
    act(() => box(2).click());
    expect(useLinkedSelection.getState()).toMatchObject({
      nodeId: 2,
      from: 'graph',
    });
    act(() => pane().click());
    expect(useLinkedSelection.getState().nodeId).toBeUndefined();
  });

  it('fits the failed boxes and their inputs for Show in graph, and marks it done', () => {
    reducedMotion = true;
    useShownInGraph.setState({
      request: { fit: [3, 1, 2], selected: 3, pulse: [3], count: 1, done: false },
    });
    render({ compact: true });
    const r = rects(true);
    const fit = viewportForBounds(
      boundsOf([r['3']!, r['1']!, r['2']!]),
      PANE.width,
      PANE.height,
      undefined,
      undefined,
      0.2
    );
    expect(shown().x).toBeCloseTo(fit.x, 6);
    expect(shown().y).toBeCloseTo(fit.y, 6);
    expect(shown().zoom).toBeCloseTo(fit.zoom, 6);
    expect(useShownInGraph.getState().request).toMatchObject({ done: true });
    expect(useShownInGraph.getState().selected).toBe(3);
    expect(box(3).dataset.shown).toBe('true');
  });

  it('offers its minimap only in the expanded graph, where it shows once the zoom bar turns it on', () => {
    render({ band: true });
    const toggle = (label: string) =>
      container.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`);
    expect(toggle('Show the minimap')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    wide = true;
    useLayoutStore.setState({ dashboardGraphShown: true, dashboardSplit: false });
    render({ band: true });
    expect(container.querySelector("[data-tour='graph-view-minimap']")).toBeNull();
    act(() => toggle('Show the minimap')!.click());
    const map = container.querySelector("[data-tour='graph-view-minimap']");
    expect(map).not.toBeNull();
    // Each box in its brick icon's colour, as its tint
    expect(
      [...map!.querySelectorAll('rect')].map((rect) => rect.style.fill)
    ).toEqual(Array(3).fill('var(--mq-logic-brick-color, currentColor)'));
  });
});
