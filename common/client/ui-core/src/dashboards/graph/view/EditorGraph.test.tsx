// @vitest-environment jsdom
// The graph editor on our own view, as React Flow's: each box where the user
// put it, measured, the wires between its handles, a drag that moves a box, a wire drawn from slot to
// slot with the same checks, a wire deleted, a double click's + menu, the lock and Reset layout.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { ModalsProvider } from '@mantine/modals';
import { PRIVATE_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import type {
  Edge,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { notifyWarning } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import type { Scope } from '../../../core/tenant/scope.ts';
import { TenantProvider } from '../../../core/tenant/TenantProvider.tsx';
import type { GraphPointer } from '../GraphAdd.tsx';
import type { AdditionalNodeProps } from '../graph-model.ts';
import { useLinkedSelection } from '../linked-selection.ts';
import { useShownInGraph } from '../show-in-graph.ts';
import {
  carryLayout,
  forgetNewLayouts,
  legacyLayoutKey,
  readLayout,
  storedLayoutKey,
} from '../layout-storage.ts';
import { getAdditionalProps } from '../stored-layout.ts';
import EditorGraph from './EditorGraph.tsx';
import type { Viewport } from './geometry.ts';

// The dagboard's state, which the graph reads through its context
const dagboard = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));
// Where the + menu opens for a double click, and whether the page's + is above the minimap
const added = vi.hoisted(() => ({
  at: null as unknown,
  aboveMinimap: undefined as boolean | undefined,
}));

// The catalogue's runtimes: none, unless a test sets them
const languages = vi.hoisted(() => ({
  runtimes: [] as { id: { org: string; bucket: string; name: string }; language?: string }[],
}));
vi.mock('../../../functions/hooks/useRuntimes.ts', () => ({
  default: () => ({ data: languages.runtimes }),
}));
vi.mock('../../hooks/useAllFunctions.ts', () => ({
  default: () => ({ data: undefined }),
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
vi.mock('../EditNodeButton.tsx', () => ({
  EditNodeButton: () => <button type="button">Edit</button>,
}));
vi.mock('../GraphAdd.tsx', () => ({
  default: ({ at }: { at: GraphPointer | null }) => {
    added.at = at;
    return null;
  },
}));
vi.mock('../../edit-mode/CanvasAdd.tsx', () => ({
  default: ({ aboveMinimap }: { aboveMinimap?: boolean }) => {
    added.aboveMinimap = aboveMinimap;
    return null;
  },
}));
vi.mock('../../components/run/InspectPanel.tsx', () => ({
  INSPECT_PANEL_WIDTH: 620,
  default: () => <aside aria-label="Run details" />,
}));
vi.mock('@microquant/ui-kit/core/utils/notification-utils.tsx', () => ({
  notifyWarning: vi.fn(),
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

const DASHBOARD_ID = 'prices';
const BUCKET = 'acme';
const PLACE = { org: ROOT_ORG, bucket: BUCKET, id: DASHBOARD_ID };
const PANE = { width: 800, height: 500 };
// Each box's size, and its slots' handles: down its left for its inputs, and its right for its
// outputs, one row each, as jsdom lays nothing out
const SIZE = { width: 200, height: 120 };
const ROW = { top: 30, height: 20, dot: 14 };
const GREEN = 'rgb(64, 192, 87)';
const RED = 'red';

function slot(name: string, type = 'int'): NamedVariable {
  return { name, type, container: 'scalar' } as NamedVariable;
}

// A function node with inputs i0, i1, ... and outputs o0, o1, ...; its input i2 takes text
function fnNode(inputs: number, outputs: number): NodeType {
  return {
    type: 'function',
    functionId: 'acme.fns/f',
    inputs: Array.from({ length: inputs }, (_, i) =>
      slot(`i${i}`, i === 2 ? 'str' : 'int')
    ),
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

// 1 and 2 feed 3
const NODES: Record<number, NodeType> = {
  1: fnNode(1, 2),
  2: fnNode(0, 1),
  3: fnNode(4, 1),
};
const EDGES: Edge[] = [edge(1, 'o0', 3, 'i0'), edge(2, 'o0', 3, 'i1')];
// Where the user put them
const POSITIONS: Record<number, { x: number; y: number }> = {
  1: { x: 0, y: 0 },
  2: { x: 0, y: 240 },
  3: { x: 480, y: 96 },
};

let container: HTMLDivElement;
let root: Root;
const inspect = vi.fn();
const readNodes = vi.fn();
const addEdge = vi.fn();
const removeEdge = vi.fn();
const setWiresEditable = vi.fn();

/** The layer's transform, as the viewport it draws */
function viewport(): Viewport {
  const match =
    /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(
      layer()?.style.transform ?? ''
    );
  return match
    ? { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) }
    : { x: 0, y: 0, zoom: 1 };
}

function stored(): Record<number, AdditionalNodeProps> {
  return JSON.parse(
    window.localStorage.getItem(storedLayoutKey(PLACE)) ?? '{}'
  ) as Record<number, AdditionalNodeProps>;
}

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
  // Each box where the layer's transform and its place put it, at its size, and each handle in its
  // slot's row on its box's edge
  const rect = (x: number, y: number, width: number, height: number) =>
    ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      if (this.dataset.tour === 'graph-view-pane') {
        return rect(0, 0, PANE.width, PANE.height);
      }
      const place = this.closest<HTMLElement>('[data-box-place]');
      if (!place) {
        return rect(0, 0, 0, 0);
      }
      const { x, y, zoom } = viewport();
      const row = Number(this.dataset.handleSlot?.slice(1));
      const [left, top, width, height] = this.dataset.handleType
        ? [
            this.dataset.handleType === 'target'
              ? -ROW.dot / 2
              : SIZE.width - ROW.dot / 2,
            ROW.top + row * ROW.height,
            ROW.dot,
            ROW.dot,
          ]
        : [0, 0, SIZE.width, SIZE.height];
      return rect(
        x + (parseFloat(place.style.left) + left) * zoom,
        y + (parseFloat(place.style.top) + top) * zoom,
        width * zoom,
        height * zoom
      );
    }
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.matches('[data-box-place]') ? SIZE.width : 0;
    }
  );
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.matches('[data-box-place]') ? SIZE.height : 0;
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  window.localStorage.setItem(
    storedLayoutKey(PLACE),
    JSON.stringify(
      Object.fromEntries(
        Object.entries(POSITIONS).map(([id, position]) => [
          id,
          { position, targetPosition: 'left', sourcePosition: 'right' },
        ])
      )
    )
  );
  dagboard.state = {
    dashboard: { id: DASHBOARD_ID, org: ROOT_ORG, bucket: BUCKET },
    nodesById: NODES,
    edges: EDGES,
    valuesByNodeId: {},
    nodeRunStates: {},
    inspected: null,
    isRootDagboard: true,
    inspect,
    readNodes,
    addEdge,
    removeEdge,
    setWiresEditable,
  };
  added.at = null;
  added.aboveMinimap = undefined;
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
  window.localStorage.clear();
  forgetNewLayouts();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(notifyWarning).mockReset();
  for (const mock of [inspect, readNodes, addEdge, removeEdge, setWiresEditable]) {
    mock.mockReset();
  }
});

function render(props: { band?: boolean } = {}) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <ModalsProvider>
            <TenantProvider scope={SCOPE}>
              <EditorGraph {...props} />
            </TenantProvider>
          </ModalsProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const pane = () =>
  container.querySelector<HTMLElement>("[data-tour='graph-view-pane']")!;
const layer = () => pane()?.firstElementChild as HTMLElement | null;
const box = (id: number) =>
  container.querySelector<HTMLElement>(`[data-box-id='${id}']`)!;
const place = (id: number) => box(id).parentElement!;
const handle = (id: number, type: 'source' | 'target', name: string) =>
  container.querySelector<HTMLElement>(
    `[data-box-place='${id}'] [data-handle-type='${type}'][data-handle-slot='${name}']`
  )!;
const wire = (id: string) =>
  container.querySelector<SVGGElement>(`[data-wire-id='${id}']`);
const control = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;
const menuItems = () =>
  [...document.querySelectorAll<HTMLElement>("[role='menuitem']")];
/** A button of the dialog shown, by its text */
const dialogButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (button) => button.textContent === text
  );

/** Chooses an item of the zoom bar's ⋯ menu, once its last menu has closed */
async function choose(text: string) {
  await vi.waitFor(() => expect(menuItems()).toEqual([]));
  click(control('More graph controls'));
  await vi.waitFor(() =>
    expect(menuItems().map((item) => item.textContent)).toContain(text)
  );
  click(menuItems().find((item) => item.textContent === text)!);
}

function pointer(target: EventTarget, type: string, clientX = 0, clientY = 0) {
  act(() => {
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }),
        { pointerId: 1 }
      )
    );
  });
}

function click(target: Element) {
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function key(target: Element, key: string, init: KeyboardEventInit = {}) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  });
}

/** Draws a wire from one handle to another */
function connect(from: HTMLElement, to: HTMLElement) {
  pointer(from, 'pointerdown');
  pointer(to, 'pointerup');
}

/** Drags a box by a distance in the flow, at the view's zoom */
function drag(id: number, dx: number, dy: number) {
  const { zoom } = viewport();
  pointer(box(id), 'pointerdown', 10, 10);
  pointer(window, 'pointermove', 10 + dx * zoom, 10 + dy * zoom);
  pointer(window, 'pointerup', 10 + dx * zoom, 10 + dy * zoom);
}

describe('the graph editor on our own view', () => {
  it("draws each node's editor box where the user put it, and fits them once it has measured them", () => {
    render();
    expect(container.querySelector("[data-graph-view='own']")).not.toBeNull();
    for (const id of [1, 2, 3]) {
      expect([place(id).style.left, place(id).style.top]).toEqual([
        `${POSITIONS[id]!.x}px`,
        `${POSITIONS[id]!.y}px`,
      ]);
      expect(box(id).getAttribute('role')).toBe('group');
    }
    // React Flow's box: its slots, each with its handle, and its edit button
    expect(
      [...box(3).querySelectorAll('[data-handle-slot]')].map(
        (dot) => `${(dot as HTMLElement).dataset.handleType}:${(dot as HTMLElement).dataset.handleSlot}`
      )
    ).toEqual(['target:i0', 'target:i1', 'target:i2', 'target:i3', 'source:o0']);
    expect(box(3).querySelector('button')!.textContent).toBe('Edit');
    expect(layer()!.style.visibility).toBe('');
    expect(readNodes).toHaveBeenCalled();
    expect(container.querySelector("[aria-label='Run details']")).not.toBeNull();
  });

  it("has the read-only graph's legend of the boxes' colours in its top right corner", () => {
    render();
    const legend = container.querySelector<HTMLElement>(
      "[data-tour='dagboard-graph-kinds']"
    );
    expect(
      legend!.closest('[data-position]')!.getAttribute('data-position')
    ).toBe('top-right');
  });

  it("draws each edge's wire from its output's handle to its input's", () => {
    render();
    const path = (id: string) =>
      wire(id)!.querySelector('[data-wire-state]')!.getAttribute('d')!;
    // 1's first output, at its right, to 3's first input, at its left, in their rows' middles
    expect(path('1:o0>3:i0')).toMatch(/^M207,37 .* 473,133$/);
    expect(path('2:o0>3:i1')).toMatch(/^M207,277 .* 473,153$/);
  });

  it('moves a box where a drag drops it, snapped to the lines, and keeps it there', () => {
    render();
    drag(1, 50, 20);
    expect(stored()[1]!.position).toEqual({ x: 48, y: 24 });
    expect([place(1).style.left, place(1).style.top]).toEqual(['48px', '24px']);
    expect(stored()[3]!.position).toEqual(POSITIONS[3]);
    // The drag opens no run details
    click(box(1));
    expect(inspect).not.toHaveBeenCalled();
  });

  it('moves the focused box a line with Shift and an arrow key, keeps it there and the focus on it, and says so', () => {
    render();
    expect(box(1).getAttribute('aria-keyshortcuts')).toBe(
      'Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight'
    );
    expect(box(1).getAttribute('aria-description')).toBe('Shift and the arrow keys move it.');
    act(() => box(1).focus());
    key(box(1), 'ArrowRight', { shiftKey: true });
    key(box(1), 'ArrowDown', { shiftKey: true });
    key(box(1), 'ArrowDown', { shiftKey: true });
    expect(stored()[1]!.position).toEqual({ x: 24, y: 48 });
    expect([place(1).style.left, place(1).style.top]).toEqual(['24px', '48px']);
    expect(stored()[1]!.auto).toBeUndefined();
    key(box(1), 'ArrowLeft', { shiftKey: true });
    key(box(1), 'ArrowUp', { shiftKey: true });
    expect(stored()[1]!.position).toEqual({ x: 0, y: 24 });
    expect(document.activeElement).toBe(box(1));
    expect(stored()[3]!.position).toEqual(POSITIONS[3]);
    // Without Shift, the arrows still move the focus
    key(box(1), 'ArrowDown');
    expect(document.activeElement).toBe(box(2));
    expect(stored()[2]!.position).toEqual(POSITIONS[2]);
  });

  it('shows the inputs a wire from an output can end at, and connects it to one', () => {
    render();
    pointer(handle(1, 'source', 'o1'), 'pointerdown');
    const colour = (id: number, name: string) =>
      handle(id, 'target', name).style.backgroundColor;
    expect(['i0', 'i1', 'i2', 'i3'].map((name) => colour(3, name))).toEqual([
      GREEN,
      GREEN,
      RED,
      GREEN,
    ]);
    pointer(handle(3, 'target', 'i3'), 'pointerup');
    expect(addEdge).toHaveBeenCalledExactlyOnceWith(edge(1, 'o1', 3, 'i3'));
    expect(colour(3, 'i0')).not.toBe(GREEN);
    expect(notifyWarning).not.toHaveBeenCalled();
  });

  it('refuses a wire between slots of different types, or one that makes a cycle', () => {
    render();
    connect(handle(1, 'source', 'o1'), handle(3, 'target', 'i2'));
    expect(notifyWarning).toHaveBeenLastCalledWith(
      'Data type mismatch',
      'The data types of the source and target nodes do not match.'
    );
    // From 3's output back to 1, which feeds it
    connect(handle(3, 'source', 'o0'), handle(1, 'target', 'i0'));
    expect(notifyWarning).toHaveBeenLastCalledWith(
      'Cycle not allowed',
      "This connection would make a cycle in the graph, which a dagboard can't have."
    );
    expect(addEdge).not.toHaveBeenCalled();
  });

  it("deletes the wire a click selects, with Delete, and shows its run details", () => {
    render();
    click(wire('2:o0>3:i1')!.lastElementChild!);
    expect(inspect).toHaveBeenLastCalledWith({
      sourceNodeId: 2,
      targetNodeId: 3,
      edge: { sourceVariableName: 'o0', targetVariableName: 'i1' },
    });
    expect(wire('2:o0>3:i1')!.hasAttribute('data-selected')).toBe(true);
    key(document.body, 'Delete');
    expect(removeEdge).toHaveBeenCalledExactlyOnceWith(EDGES[1]);
  });

  it('names each wire, which the keys reach from a box, move along, click and delete', () => {
    render();
    const first = wire('1:o0>3:i0')!;
    const second = wire('2:o0>3:i1')!;
    expect(first.getAttribute('role')).toBe('button');
    expect(first.getAttribute('aria-label')).toMatch(/^Wire 1 f o0 → 3 f i0: /);
    // Tab goes on from the focused box to its first wire, after the boxes
    expect(first.tabIndex).toBe(0);
    expect(second.tabIndex).toBe(-1);
    const places = [...layer()!.children];
    expect(places.indexOf(place(3))).toBeLessThan(
      places.indexOf(first.ownerSVGElement as unknown as Element)
    );
    act(() => box(2).focus());
    expect(second.tabIndex).toBe(0);
    expect(first.tabIndex).toBe(-1);

    // Up and down move along the wires, and left and right go to a wire's ends
    act(() => second.focus());
    key(second, 'ArrowUp');
    expect(document.activeElement).toBe(first);
    key(first, 'ArrowDown');
    expect(document.activeElement).toBe(second);
    key(second, 'ArrowLeft');
    expect(document.activeElement).toBe(box(2));
    act(() => second.focus());
    key(second, 'ArrowRight');
    expect(document.activeElement).toBe(box(3));

    // Enter clicks it, which shows its run details, and Delete deletes it
    act(() => second.focus());
    key(second, 'Enter');
    expect(inspect).toHaveBeenLastCalledWith({
      sourceNodeId: 2,
      targetNodeId: 3,
      edge: { sourceVariableName: 'o0', targetVariableName: 'i1' },
    });
    key(second, 'Delete');
    expect(removeEdge).toHaveBeenCalledExactlyOnceWith(EDGES[1]);
    key(first, 'Backspace');
    expect(removeEdge).toHaveBeenLastCalledWith(EDGES[0]);
  });

  it('keeps the focus in the graph as the keys delete a wire: the next one, else the one before, else its source box', () => {
    dagboard.state.edges = [...EDGES, edge(1, 'o1', 3, 'i3')];
    // The edge goes, and the graph draws the edges left
    removeEdge.mockImplementation((gone: Edge) => {
      dagboard.state = {
        ...dagboard.state,
        edges: (dagboard.state.edges as Edge[]).filter((e) => e !== gone),
      };
    });
    const remove = (id: string, by = 'Delete') => {
      act(() => wire(id)!.focus());
      key(wire(id)!, by);
      render();
      expect(wire(id)).toBeNull();
    };
    render();

    remove('2:o0>3:i1');
    expect(document.activeElement).toBe(wire('1:o1>3:i3'));
    // The last wire's goes to the one before it
    remove('1:o1>3:i3', 'Backspace');
    expect(document.activeElement).toBe(wire('1:o0>3:i0'));
    // With no wire left, to the deleted wire's source box
    remove('1:o0>3:i0');
    expect(document.activeElement).toBe(box(1));
  });

  it('moves the focus on from a wire that a click selected and Delete deletes', () => {
    removeEdge.mockImplementation((gone: Edge) => {
      dagboard.state = {
        ...dagboard.state,
        edges: (dagboard.state.edges as Edge[]).filter((e) => e !== gone),
      };
    });
    render();
    // A click focuses the wire, and selects it
    act(() => wire('1:o0>3:i0')!.focus());
    click(wire('1:o0>3:i0')!.lastElementChild!);
    key(document.body, 'Delete');
    render();
    expect(wire('1:o0>3:i0')).toBeNull();
    expect(document.activeElement).toBe(wire('2:o0>3:i1'));
  });

  it("lets the run details delete a wire while it's unlocked, by touch too", async () => {
    render();
    expect(setWiresEditable).toHaveBeenLastCalledWith(true);
    await choose('Lock the graph');
    expect(setWiresEditable).toHaveBeenLastCalledWith(false);
    await choose('Unlock the graph');
    expect(setWiresEditable).toHaveBeenLastCalledWith(true);
    act(() => root.unmount());
    expect(setWiresEditable).toHaveBeenLastCalledWith(false);
    root = createRoot(container);
  });

  it('opens the + menu where the empty graph is double clicked, for a node there', () => {
    render();
    const { x, y, zoom } = viewport();
    act(() => {
      pane().dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, clientX: 300, clientY: 250 })
      );
    });
    expect(added.at).toEqual({
      left: 300,
      top: 250,
      position: { x: (300 - x) / zoom, y: (250 - y) / zoom },
    });
    expect(viewport()).toEqual({ x, y, zoom });
  });

  it("drags, connects and deletes nothing while locked, from the zoom bar's ⋯ menu", async () => {
    render();
    const more = control('More graph controls');
    expect(more.hasAttribute('data-on')).toBe(false);
    await choose('Lock the graph');
    // A dot on ⋯ says the graph is locked, and its item unlocks it
    expect(more.hasAttribute('data-on')).toBe(true);

    drag(1, 96, 96);
    expect(stored()[1]!.position).toEqual(POSITIONS[1]);
    // Nor do Shift and the arrows move a box, which doesn't offer them
    act(() => box(1).focus());
    key(box(1), 'ArrowRight', { shiftKey: true });
    expect(stored()[1]!.position).toEqual(POSITIONS[1]);
    expect(box(1).hasAttribute('aria-keyshortcuts')).toBe(false);
    connect(handle(1, 'source', 'o1'), handle(3, 'target', 'i3'));
    click(wire('2:o0>3:i1')!.lastElementChild!);
    expect(wire('2:o0>3:i1')!.hasAttribute('data-selected')).toBe(false);
    key(document.body, 'Delete');
    // Nor the keys on the wire the focus is on
    act(() => wire('2:o0>3:i1')!.focus());
    key(wire('2:o0>3:i1')!, 'Delete');
    expect(addEdge).not.toHaveBeenCalled();
    expect(removeEdge).not.toHaveBeenCalled();
    // The run details still open
    expect(inspect).toHaveBeenCalled();

    await choose('Unlock the graph');
    expect(more.hasAttribute('data-on')).toBe(false);
    drag(1, 96, 96);
    expect(stored()[1]!.position).toEqual({ x: 96, y: 96 });
  });

  it("asks before Reset layout, in the zoom bar's ⋯ menu, forgets where the user put the boxes, and puts every box back where it goes by default", async () => {
    render();
    const moved = stored();
    await choose('Reset layout');
    // Nothing is forgotten until the user says so, and Cancel keeps it all
    await vi.waitFor(() => expect(dialogButton('Reset')).toBeDefined());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Reset graph layoutThis can\'t be undone.Every box you moved goes back to where the app places it.'
    );
    expect(stored()).toEqual(moved);
    click(dialogButton('Cancel')!);
    await vi.waitFor(() => expect(dialogButton('Cancel')).toBeUndefined());
    expect(stored()).toEqual(moved);
    expect(place(1).style.left).toBe(`${POSITIONS[1]!.x}px`);

    await choose('Reset layout');
    await vi.waitFor(() => expect(dialogButton('Reset')).toBeDefined());
    click(dialogButton('Reset')!);
    const laidOut = getAdditionalProps(NODES, EDGES, {}, () => SIZE.height);
    await vi.waitFor(() => expect(stored()).toEqual(laidOut));
    for (const id of [1, 2, 3]) {
      expect(place(id).style.left).toBe(`${laidOut[id]!.position.x}px`);
      expect(place(id).style.top).toBe(`${laidOut[id]!.position.y}px`);
    }
  });

  it('resets a layout the user has moved nothing in at once, since it forgets nothing of theirs', async () => {
    window.localStorage.removeItem(storedLayoutKey(PLACE));
    render();
    await choose('Reset layout');
    const laidOut = getAdditionalProps(NODES, EDGES, {}, () => SIZE.height);
    expect(stored()).toEqual(laidOut);
    expect(dialogButton('Reset')).toBeUndefined();
  });

  it('places the boxes one under another by the heights it measured, and a moved box stays the user\'s', () => {
    window.localStorage.removeItem(storedLayoutKey(PLACE));
    // 1, above 2 in the first column, is far taller than its slots make it seem
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        const id = this.dataset.boxPlace;
        return id === undefined ? 0 : id === '1' ? 600 : SIZE.height;
      }
    );
    render();
    expect(stored()[1]!.position.y).toBe(0);
    expect(stored()[2]).toMatchObject({ position: { y: 620 }, auto: true });
    expect(place(2).style.top).toBe('620px');

    drag(2, 0, 48);
    expect(stored()[2]!.position.y).toBe(672);
    expect(stored()[2]!.auto).toBeUndefined();
  });

  it("keeps a new dagboard's layout to itself, gives it to the dagboard it's saved as, and the next new one starts afresh", () => {
    window.localStorage.removeItem(storedLayoutKey(PLACE));
    const NEW = { ...PLACE, id: NEW_PAGE_ID };
    const reopen = (place: typeof PLACE) => {
      act(() => root.unmount());
      root = createRoot(container);
      dagboard.state = { ...dagboard.state, dashboard: place };
      render();
    };
    reopen(NEW);
    const laidOut = { left: place(1).style.left, top: place(1).style.top };
    drag(1, 4800, 4800);
    const moved = { left: place(1).style.left, top: place(1).style.top };
    expect(moved).not.toEqual(laidOut);
    // Nothing of a new dagboard's is kept in the browser
    expect(window.localStorage.getItem(storedLayoutKey(NEW))).toBeNull();

    // Saved as "prices", as the save does, it keeps the arrangement
    carryLayout(NEW, PLACE);
    expect(readLayout(NEW)).toBeUndefined();
    reopen(PLACE);
    expect({ left: place(1).style.left, top: place(1).style.top }).toEqual(moved);

    // The next new dagboard has no layout but its own
    reopen(NEW);
    expect({ left: place(1).style.left, top: place(1).style.top }).toEqual(laidOut);
    // Nor does a dagboard of the same name in another bucket
    reopen({ ...PLACE, bucket: 'repo' });
    expect({ left: place(1).style.left, top: place(1).style.top }).toEqual(laidOut);
  });

  it("reads the layout kept by the dagboard's name alone once, in the workspace's own bucket", () => {
    const kept = window.localStorage.getItem(storedLayoutKey(PLACE))!;
    window.localStorage.removeItem(storedLayoutKey(PLACE));
    window.localStorage.setItem(legacyLayoutKey(DASHBOARD_ID), kept);
    const own = { ...PLACE, bucket: PRIVATE_BUCKET };
    dagboard.state = { ...dagboard.state, dashboard: own };
    render();
    expect(place(3).style.left).toBe(`${POSITIONS[3]!.x}px`);
    expect(place(3).style.top).toBe(`${POSITIONS[3]!.y}px`);
    expect(window.localStorage.getItem(legacyLayoutKey(DASHBOARD_ID))).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(storedLayoutKey(own))!)).toEqual(
      JSON.parse(kept)
    );
  });

  it('offers the minimap, hidden until the zoom bar shows it, and the + moves up only while it shows', () => {
    render();
    expect(container.querySelector("[data-tour='graph-view-minimap']")).toBeNull();
    expect(added.aboveMinimap).toBe(false);
    click(control('Show the minimap'));
    expect(container.querySelector("[data-tour='graph-view-minimap']")).not.toBeNull();
    expect(added.aboveMinimap).toBe(true);
    click(control('Hide the minimap'));
    expect(added.aboveMinimap).toBe(false);
  });

  it("selects a box's panel in the split, which offers no minimap", () => {
    useLinkedSelection.setState({ linked: true });
    render({ band: true });
    expect(container.querySelector("[aria-label='Run details']")).toBeNull();
    expect(control('Show the minimap')).toBeNull();
    expect(added.aboveMinimap).toBe(false);
    click(box(2));
    expect(inspect).toHaveBeenLastCalledWith({ nodeId: 2 });
    expect(useLinkedSelection.getState()).toMatchObject({ nodeId: 2, from: 'graph' });
    click(pane());
    expect(useLinkedSelection.getState().nodeId).toBeUndefined();
  });
});
