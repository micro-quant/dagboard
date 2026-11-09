// @vitest-environment jsdom
// Our own graph view: its boxes and wires, how it fits, pans and zooms, its
// clicks, its keys, and its zoom bar.
import { act, createRef, forwardRef, memo } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { boundsOf, viewportForBounds, type Viewport } from './geometry.ts';
import GraphView, {
  type BoxProps,
  type GraphViewHandle,
  type ViewBox,
  type ViewWire,
} from './GraphView.tsx';
import { MINIMAP_KEY } from './Minimap.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const PANE = { width: 800, height: 500 };

// 1 and 2 feed 3
const BOXES: ViewBox[] = [
  { id: '1', rect: { x: 0, y: 0, width: 184, height: 32 }, color: 'orange' },
  { id: '2', rect: { x: 0, y: 52, width: 184, height: 32 }, color: 'orange' },
  { id: '3', rect: { x: 256, y: 26, width: 184, height: 32 }, color: 'green' },
];
const WIRES: ViewWire[] = [
  {
    id: '1-3',
    source: '1',
    target: '3',
    from: { x: 188, y: 16 },
    to: { x: 252, y: 42 },
    state: 'done',
  },
  {
    id: '2-3',
    source: '2',
    target: '3',
    from: { x: 188, y: 68 },
    to: { x: 252, y: 42 },
    state: 'running',
  },
];

let container: HTMLDivElement;
let root: Root;
let resize: ((size: { width: number; height: number }) => void) | undefined;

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
  // The pane's size, which jsdom doesn't lay out
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return this.dataset.tour === 'graph-view-pane'
        ? ({ ...PANE, left: 0, top: 0, right: PANE.width, bottom: PANE.height, x: 0, y: 0 } as DOMRect)
        : ({ width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect);
    }
  );
  resize = undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = (size) =>
          callback(
            [{ contentRect: size } as ResizeObserverEntry],
            this as unknown as ResizeObserver
          );
      }
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(MINIMAP_KEY);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(props: Partial<Parameters<typeof GraphView>[0]> = {}) {
  const view = createRef<GraphViewHandle>();
  const handlers = {
    onBoxClick: vi.fn(),
    onWireClick: vi.fn(),
    onPaneClick: vi.fn(),
    onMoveStart: vi.fn(),
  };
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <GraphView
            ref={view}
            boxes={BOXES}
            wires={WIRES}
            renderBox={(id, boxProps: BoxProps) => (
              <div aria-label={`box ${id}`} {...boxProps} />
            )}
            lineColor="#eee"
            {...handlers}
            {...props}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return { view: view.current!, ...handlers };
}

const pane = () =>
  container.querySelector<HTMLElement>("[data-tour='graph-view-pane']")!;
const layer = () => pane().firstElementChild as HTMLElement;
const box = (id: string) =>
  container.querySelector<HTMLElement>(`[data-box-id='${id}']`)!;
const wire = (id: string) =>
  container.querySelector<SVGGElement>(`[data-wire-id='${id}']`)!;
const control = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;
/** The zoom bar's zoom, which opens its menu */
const zoomLevel = () =>
  container.querySelector<HTMLButtonElement>(
    "button[aria-label^='Zoom '][aria-haspopup]"
  )!;
const minimap = () =>
  container.querySelector<SVGSVGElement>("[data-tour='graph-view-minimap']");
/** The open menu's items, in its dropdown, which is on the page's body */
const menuItems = () =>
  [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].map(
    (item) => item.textContent
  );
const menuItem = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find(
    (item) => item.textContent === text
  );

/** Opens a menu by its button, once the last one has closed, and waits for its items */
async function openMenu(button: Element) {
  await vi.waitFor(() => expect(menuItems()).toEqual([]));
  click(button);
  await vi.waitFor(() => expect(menuItems()).not.toEqual([]));
}

/** The layer's transform, as the viewport it draws */
function shown(): Viewport {
  const match =
    /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(
      layer().style.transform
    );
  expect(match).not.toBeNull();
  return { x: Number(match![1]), y: Number(match![2]), zoom: Number(match![3]) };
}

function expectViewport(actual: Viewport, expected: Viewport) {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.zoom).toBeCloseTo(expected.zoom, 6);
}

const FITTED = viewportForBounds(
  boundsOf(BOXES.map((b) => b.rect)),
  PANE.width,
  PANE.height
);

function key(target: Element, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

function click(target: Element) {
  act(() => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('our own graph view', () => {
  it('draws each box where the layout puts it, in one layer, and each wire with its state', () => {
    render();
    expect(
      BOXES.map(({ id }) => {
        const { left, top } = box(id).parentElement!.style;
        return [left, top];
      })
    ).toEqual([
      ['0px', '0px'],
      ['0px', '52px'],
      ['256px', '26px'],
    ]);
    const done = wire('1-3').querySelector('[data-wire-state]')!;
    expect(done.getAttribute('data-wire-state')).toBe('done');
    expect(done.getAttribute('d')).toBe('M188,16 C220,16 220,42 252,42');
    expect(wire('1-3').getAttribute('aria-label')).toBe('Done wire');
    expect(wire('1-3').querySelector('title')!.textContent).toBe('Done');
    // A running wire moves; each ends in an arrowhead of its state's colour
    const running = wire('2-3').querySelector('[data-wire-state]')!;
    expect(running.getAttribute('class')).toMatch(/moving/);
    const arrow = running.getAttribute('marker-end')!;
    const marker = container.querySelector(
      `marker[id='${/url\(#(.+)\)/.exec(arrow)![1]}']`
    );
    expect(marker?.querySelector('path')!.getAttribute('fill')).toBe(
      'var(--mq-graph-wire-running, var(--mantine-color-orange-8))'
    );
  });

  it('fits the graph as it opens, and again on Fit, as React Flow does', () => {
    const { view, onMoveStart } = render();
    expectViewport(shown(), FITTED);
    expect(layer().style.visibility).toBe('');
    // The background's lines move and scale with it
    expect(pane().style.backgroundSize).toBe(
      `${24 * FITTED.zoom}px ${24 * FITTED.zoom}px`
    );

    act(() => view.setViewport({ x: 5, y: 6, zoom: 0.5 }));
    expectViewport(shown(), { x: 5, y: 6, zoom: 0.5 });
    expect(onMoveStart).not.toHaveBeenCalled();
    click(control('Fit view'));
    expectViewport(shown(), FITTED);
    expect(onMoveStart).toHaveBeenCalledOnce();
  });

  it('zooms by its buttons and keys about the middle, within its range, as the viewer moves it', () => {
    const { view, onMoveStart } = render();
    act(() => view.setViewport({ x: 0, y: 0, zoom: 1 }));
    click(control('Zoom in'));
    expectViewport(shown(), { x: -80, y: -50, zoom: 1.2 });
    click(control('Zoom out'));
    expect(shown().zoom).toBeCloseTo(1, 6);
    key(pane(), '-');
    expect(shown().zoom).toBeCloseTo(1 / 1.2, 6);
    key(pane(), '+');
    expect(shown().zoom).toBeCloseTo(1, 6);
    // No more than 200 %
    act(() => view.setViewport({ x: 0, y: 0, zoom: 1.9 }));
    click(control('Zoom in'));
    expect(shown().zoom).toBeCloseTo(2, 6);
    expect(onMoveStart).toHaveBeenCalledTimes(5);
  });

  it('shows the zoom in percent in its bar, as the view moves, and its menu sets it or fits', async () => {
    const { view, onMoveStart } = render();
    const bar = container.querySelector("[data-tour='graph-view-controls']")!;
    expect(
      [...bar.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual([
      'Zoom out',
      `Zoom ${Math.round(FITTED.zoom * 100)}%`,
      'Zoom in',
      'Fit view',
    ]);
    act(() => view.setViewport({ x: 0, y: 0, zoom: 1 }));
    expect(zoomLevel().textContent).toBe('100%');
    click(control('Zoom in'));
    expect(zoomLevel().textContent).toBe('120%');
    expect(zoomLevel().getAttribute('aria-label')).toBe('Zoom 120%');

    // About the middle, as the buttons zoom
    await openMenu(zoomLevel());
    expect(menuItems()).toEqual(['Fit', '50%', '100%', '200%']);
    click(menuItem('200%')!);
    expectViewport(shown(), { x: -400, y: -250, zoom: 2 });
    expect(zoomLevel().textContent).toBe('200%');
    await openMenu(zoomLevel());
    click(menuItem('50%')!);
    expectViewport(shown(), { x: 200, y: 125, zoom: 0.5 });
    await openMenu(zoomLevel());
    click(menuItem('Fit')!);
    expectViewport(shown(), FITTED);
    expect(onMoveStart).toHaveBeenCalledTimes(4);
  });

  it("shows the view's own control in its bar, or more than one in its ⋯ menu, saying what each does", async () => {
    const lock = vi.fn();
    const reset = vi.fn();
    render({
      controls: [
        { label: 'Lock', title: 'Lock it', icon: 'tabler:lock', pressed: false, onClick: lock },
      ],
    });
    expect(control('Lock').title).toBe('Lock it');
    expect(control('Lock').getAttribute('aria-pressed')).toBe('false');
    click(control('Lock'));
    expect(lock).toHaveBeenCalledOnce();
    expect(control('More graph controls')).toBeNull();

    render({
      controls: [
        { label: 'Reset', icon: 'tabler:x', onClick: reset },
        { label: 'Lock', title: 'Unlock it', icon: 'tabler:lock', pressed: true, onClick: lock },
      ],
    });
    expect(control('Lock')).toBeNull();
    // A dot on it says that one of them is on
    expect(control('More graph controls').hasAttribute('data-on')).toBe(true);
    await openMenu(control('More graph controls'));
    expect(menuItems()).toEqual(['Reset', 'Unlock it']);
    click(menuItem('Unlock it')!);
    expect(lock).toHaveBeenCalledTimes(2);
    await openMenu(control('More graph controls'));
    click(menuItem('Reset')!);
    expect(reset).toHaveBeenCalledOnce();
  });

  it('pans by the arrow keys on the pane and by the wheel, and zooms by ctrl and the wheel', () => {
    const { view, onMoveStart } = render();
    act(() => view.setViewport({ x: 0, y: 0, zoom: 0.5 }));
    key(pane(), 'ArrowRight');
    expectViewport(shown(), { x: -48, y: 0, zoom: 0.5 });
    key(pane(), 'ArrowUp');
    expectViewport(shown(), { x: -48, y: 48, zoom: 0.5 });

    const wheel = (init: WheelEventInit) =>
      act(() => {
        pane().dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
        );
      });
    wheel({ deltaX: 10, deltaY: 30 });
    expectViewport(shown(), { x: -58, y: 18, zoom: 0.5 });
    // Shift turns the wheel across
    wheel({ deltaY: 20, shiftKey: true });
    expectViewport(shown(), { x: -78, y: 18, zoom: 0.5 });
    wheel({ deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 });
    expect(shown().zoom).toBeGreaterThan(0.5);
    expect(onMoveStart).toHaveBeenCalledTimes(5);
  });

  it("leaves the browser's keys to it: Ctrl/⌘ + and − zoom the page, and Alt or ⌘ with an arrow go back", () => {
    const { view } = render();
    act(() => view.setViewport({ x: 0, y: 0, zoom: 1 }));
    /** Whether the graph took the key, which the browser then doesn't act on */
    const taken = (target: Element, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(taken(pane(), { key: '=', ctrlKey: true })).toBe(false);
    expect(taken(pane(), { key: '-', metaKey: true })).toBe(false);
    expect(taken(pane(), { key: 'ArrowLeft', altKey: true })).toBe(false);
    expectViewport(shown(), { x: 0, y: 0, zoom: 1 });
    act(() => box('1').focus());
    expect(taken(box('1'), { key: 'ArrowRight', metaKey: true })).toBe(false);
    expect(document.activeElement).toBe(box('1'));
    act(() => wire('1-3').focus());
    expect(taken(wire('1-3'), { key: 'ArrowLeft', altKey: true })).toBe(false);
    expect(document.activeElement).toBe(wire('1-3'));
    // The plain keys, and Shift, are the graph's
    expect(taken(pane(), { key: '+', shiftKey: true })).toBe(true);
    expect(shown().zoom).toBeCloseTo(1.2, 6);
  });

  it('fits it again as the pane resizes, until the viewer moves it', () => {
    const { view } = render();
    act(() => resize!({ width: 400, height: 300 }));
    expectViewport(
      shown(),
      viewportForBounds(boundsOf(BOXES.map((b) => b.rect)), 400, 300)
    );
    key(pane(), 'ArrowLeft');
    const moved = shown();
    act(() => resize!({ width: 600, height: 300 }));
    expectViewport(shown(), moved);
    // The view's own moves stop it too
    click(control('Fit view'));
    act(() => view.setViewport({ x: 1, y: 2, zoom: 1 }));
    act(() => resize!({ width: 500, height: 300 }));
    expectViewport(shown(), { x: 1, y: 2, zoom: 1 });
  });

  it("turns a point on the screen into the flow's, and fits a part of it", () => {
    const { view } = render();
    act(() => view.setViewport({ x: 100, y: 50, zoom: 0.5 }));
    expect(view.screenToFlow({ x: 300, y: 250 })).toEqual({ x: 400, y: 400 });
    const part = BOXES[2]!.rect;
    act(() => view.fitBounds(part, { width: 600, padding: 0.2 }));
    expectViewport(
      shown(),
      viewportForBounds(part, 600, PANE.height, 0.2, 1.2, 0.2)
    );
  });

  it('says which box, wire, or the pane was clicked', () => {
    const { onBoxClick, onWireClick, onPaneClick } = render();
    click(box('2'));
    expect(onBoxClick).toHaveBeenCalledWith('2');
    click(wire('1-3').lastElementChild!);
    expect(onWireClick).toHaveBeenCalledWith(WIRES[0]);
    expect(onPaneClick).not.toHaveBeenCalled();
    click(pane());
    expect(onPaneClick).toHaveBeenCalledOnce();
  });

  it('moves the focus along the wires with the arrow keys, and Enter clicks a box', () => {
    const { onBoxClick } = render();
    // Tab reaches one box, the first, then the last one focused
    expect(BOXES.map(({ id }) => box(id).tabIndex)).toEqual([0, -1, -1]);
    act(() => box('1').focus());
    key(box('1'), 'ArrowRight');
    expect(document.activeElement).toBe(box('3'));
    expect(BOXES.map(({ id }) => box(id).tabIndex)).toEqual([-1, -1, 0]);
    key(box('3'), 'ArrowLeft');
    expect(document.activeElement).toBe(box('1'));
    key(box('1'), 'ArrowDown');
    expect(document.activeElement).toBe(box('2'));
    // A box's arrow keys don't pan
    const before = shown();
    key(box('2'), 'ArrowLeft');
    expectViewport(shown(), before);
    key(box('2'), 'Enter');
    expect(onBoxClick).toHaveBeenCalledWith('2');
    expect(box('2').getAttribute('role')).toBe('button');
  });

  it('brings the box the focus reaches into view', () => {
    const { view } = render();
    act(() => view.setViewport({ x: -1000, y: 0, zoom: 1 }));
    vi.useFakeTimers({
      toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    });
    try {
      act(() => box('1').focus());
      act(() => vi.advanceTimersByTime(500));
      expectViewport(shown(), { x: 16, y: 16, zoom: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders a memoized box again only as its tab stop moves, whatever its handlers', () => {
    const renders = new Map<string, number>();
    const CountedBox = memo(function CountedBox(props: BoxProps) {
      renders.set(props['data-box-id'], (renders.get(props['data-box-id']) ?? 0) + 1);
      return <div {...props} />;
    });
    const renderBox = (_id: string, boxProps: BoxProps) => <CountedBox {...boxProps} />;
    render({ renderBox });
    const opened = new Map(renders);
    // The page renders the view again, with new handlers
    render({ renderBox, onBoxClick: vi.fn(), onWireClick: vi.fn() });
    expect(renders).toEqual(opened);
    // The tab stop moves from 1 to 3
    act(() => box('3').focus());
    expect(renders.get('2')).toBe(opened.get('2'));
    expect(renders.get('1')).toBe(opened.get('1')! + 1);
    expect(renders.get('3')).toBe(opened.get('3')! + 1);
  });

  it('offers a minimap where it is given, hidden until the bar shows it, as the browser keeps', () => {
    render();
    expect(control('Show the minimap')).toBeNull();
    render({ minimap: true });
    expect(minimap()).toBeNull();
    click(control('Show the minimap'));
    expect(minimap()).not.toBeNull();
    expect(control('Hide the minimap').hasAttribute('data-active')).toBe(true);
    expect(localStorage.getItem(MINIMAP_KEY)).toBe('true');

    // A view that opens again shows it as the viewer left it
    act(() => root.unmount());
    root = createRoot(container);
    render({ minimap: true });
    expect(minimap()).not.toBeNull();
    click(control('Hide the minimap'));
    expect(minimap()).toBeNull();
    expect(localStorage.getItem(MINIMAP_KEY)).toBe('false');
    expect(control('Show the minimap')).not.toBeNull();
  });

  it('shows a minimap of the boxes and the view, which a drag moves', () => {
    localStorage.setItem(MINIMAP_KEY, 'true');
    const { view, onMoveStart } = render({ minimap: true });
    const map = minimap()!;
    expect(map.getAttribute('width')).toBe('160');
    expect(map.getAttribute('height')).toBe('100');
    expect(map.querySelectorAll('rect')).toHaveLength(3);
    expect(map.querySelector('rect')!.style.fill).toBe('orange');
    act(() => view.setViewport({ x: 0, y: 0, zoom: 1 }));
    // A veil over the rest, and what the view shows outlined
    const [veilPath, outline] = map.querySelectorAll('path');
    const veil = veilPath!.getAttribute('d');
    expect(veil).toContain('M0,0h800v500h-800z');
    expect(outline!.getAttribute('d')).toBe('M0,0h800v500h-800z');

    const pointer = (type: string, clientX: number) =>
      act(() => {
        map.dispatchEvent(
          Object.assign(new MouseEvent(type, { bubbles: true, clientX }), {
            pointerId: 1,
          })
        );
      });
    pointer('pointerdown', 10);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(shown().x).toBeLessThan(0);
    expect(onMoveStart).toHaveBeenCalledOnce();
    expect(map.querySelector('path')!.getAttribute('d')).not.toBe(veil);
  });
});

// The editor's boxes draw at their own sizes, with handles on their edges: 1
// and 2 have an output, and 3 two inputs and an output. Each sets its size, and each handle its
// place in its box, which the layout below reads, as jsdom lays nothing out.
const SIZE = { width: 184, height: 32 };
const HANDLES: Record<string, [type: string, slot: string, at: string][]> = {
  '1': [['source', 'out', '180,12,8,8']],
  '2': [['source', 'out', '180,12,8,8']],
  '3': [
    ['target', 'a', '-4,8,8,8'],
    ['target', 'b', '-4,20,8,8'],
    ['source', 'out', '180,12,8,8'],
  ],
};

function editorBox(id: string, props: BoxProps) {
  return (
    <div {...props} aria-label={`box ${id}`} data-size={`${SIZE.width},${SIZE.height}`}>
      {HANDLES[id]!.map(([type, slot, at]) => (
        <span key={type + slot} data-handle-type={type} data-handle-slot={slot} data-at={at} />
      ))}
      <button type="button">Edit {id}</button>
      <input aria-label={`Name of ${id}`} />
    </div>
  );
}

const handle = (id: string, type: string, slot: string) =>
  container.querySelector<HTMLElement>(
    `[data-box-place='${id}'] [data-handle-type='${type}'][data-handle-slot='${slot}']`
  )!;
const place = (id: string) => box(id).parentElement!;
const drawn = () =>
  container.querySelector("[data-tour='graph-view-connection']");

function pointer(
  target: EventTarget,
  type: string,
  clientX: number,
  clientY: number,
  init: MouseEventInit = {}
) {
  act(() => {
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...init }),
        { pointerId: 1 }
      )
    );
  });
}

describe('our own graph view, as the editor', () => {
  beforeEach(() => {
    // Each box where the layer's transform and its place put it, at its size, and each handle at its
    // place in its box
    const viewport = () => {
      const match =
        /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(
          layer()?.style.transform ?? ''
        );
      return match
        ? { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) }
        : { x: 0, y: 0, zoom: 1 };
    };
    const sized = (element: HTMLElement) =>
      (element.matches('[data-box-place]')
        ? (element.firstElementChild as HTMLElement | null)
        : element
      )?.dataset.size?.split(',').map(Number) ?? [0, 0];
    const rect = (x: number, y: number, width: number, height: number) =>
      ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.dataset.tour === 'graph-view-pane') {
          return rect(0, 0, PANE.width, PANE.height);
        }
        const at = this.closest<HTMLElement>('[data-box-place]');
        if (!at) {
          return rect(0, 0, 0, 0);
        }
        const { x, y, zoom } = viewport();
        const [left, top, width, height] = this.dataset.at
          ? this.dataset.at.split(',').map(Number)
          : [0, 0, ...sized(at)];
        return rect(
          x + (parseFloat(at.style.left) + left!) * zoom,
          y + (parseFloat(at.style.top) + top!) * zoom,
          width! * zoom,
          height! * zoom
        );
      }
    );
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        return sized(this)[0]!;
      }
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return sized(this)[1]!;
      }
    );
  });

  function renderEditor(props: Partial<Parameters<typeof GraphView>[0]> = {}) {
    const handlers = {
      onBoxMove: vi.fn(),
      onConnect: vi.fn(),
      onConnectStart: vi.fn(),
      onConnectEnd: vi.fn(),
      onWireDelete: vi.fn(),
      onPaneDoubleClick: vi.fn(),
      // The handles within reach are those it measured
      onMeasure: vi.fn(),
    };
    const rendered = render({
      renderBox: editorBox,
      boxRole: 'group',
      ...handlers,
      ...props,
    });
    act(() => rendered.view.setViewport({ x: 0, y: 0, zoom: 1 }));
    return { ...rendered, ...handlers };
  }

  it('measures the boxes, and fits them as it opens once they have their sizes', () => {
    const onMeasure = vi.fn();
    const unsized = BOXES.map((b) => ({ ...b, rect: { ...b.rect, width: 0, height: 0 } }));
    render({ boxes: unsized, wires: [], renderBox: editorBox, onMeasure, ready: false });
    expect(layer().style.visibility).toBe('hidden');
    expect(onMeasure).toHaveBeenCalledOnce();
    const measured = onMeasure.mock.lastCall![0] as Map<string, unknown>;
    expect([...measured.keys()]).toEqual(['1', '2', '3']);
    // An output's wire leaves its dot's right, and an input's meets its dot's left, in the middle
    expect(measured.get('3')).toEqual({
      ...SIZE,
      handles: [
        { slot: 'a', type: 'target', x: -4, y: 12 },
        { slot: 'b', type: 'target', x: -4, y: 24 },
        { slot: 'out', type: 'source', x: 188, y: 16 },
      ],
    });

    // With their sizes, the same as before, it fits them, and reports nothing new
    render({ renderBox: editorBox, onMeasure, ready: true });
    expect(onMeasure).toHaveBeenCalledOnce();
    expect(layer().style.visibility).toBe('');
    expectViewport(shown(), FITTED);
    // A box that goes is forgotten
    render({ boxes: BOXES.slice(0, 2), wires: [], renderBox: editorBox, onMeasure, ready: true });
    expect([...(onMeasure.mock.lastCall![0] as Map<string, unknown>).keys()]).toEqual(['1', '2']);
  });

  it('drags a box, its wires with it, snapped to the lines, and moves it where it drops, with no click', () => {
    const { view, onBoxMove, onBoxClick } = renderEditor();
    act(() => view.setViewport({ x: 0, y: 0, zoom: 0.5 }));
    pointer(box('1'), 'pointerdown', 10, 10);
    // Less than a few pixels is a click
    pointer(window, 'pointermove', 11, 11);
    expect(place('1').hasAttribute('data-dragging')).toBe(false);
    // 50 by 20 at half size is 100 by 40 in the flow, which snaps to 96 by 48
    pointer(window, 'pointermove', 60, 30);
    expect(place('1').hasAttribute('data-dragging')).toBe(true);
    expect([place('1').style.left, place('1').style.top]).toEqual(['96px', '48px']);
    expect(
      wire('1-3').querySelector('[data-wire-state]')!.getAttribute('d')
    ).toMatch(/^M284,64 /);
    expect(onBoxMove).not.toHaveBeenCalled();
    pointer(window, 'pointerup', 60, 30);
    expect(onBoxMove).toHaveBeenCalledExactlyOnceWith('1', { x: 96, y: 48 });
    expect(place('1').hasAttribute('data-dragging')).toBe(false);
    // The click that ends the drag opens nothing, and the next one does
    click(box('1'));
    expect(onBoxClick).not.toHaveBeenCalled();
    click(box('1'));
    expect(onBoxClick).toHaveBeenCalledWith('1');

    // A press that hardly moves is a click
    pointer(box('2'), 'pointerdown', 10, 40);
    pointer(window, 'pointermove', 11, 41);
    pointer(window, 'pointerup', 11, 41);
    click(box('2'));
    expect(onBoxMove).toHaveBeenCalledOnce();
    expect(onBoxClick).toHaveBeenCalledWith('2');
  });

  it('keeps a dragged box under the pointer as the view moves, and lets the next click through once the drag ends outside it', async () => {
    const { view, onBoxMove, onBoxClick } = renderEditor();
    // Box 1's top left is at the flow's origin; the press grabs it 10 by 10 in
    pointer(box('1'), 'pointerdown', 10, 10);
    // The view pans 40 to the right as the press brings the box into view
    act(() => view.setViewport({ x: 40, y: 0, zoom: 1 }));
    pointer(window, 'pointermove', 110, 58);
    // The pointer is at 70 by 58 in the flow, so the grabbed point is there: the box at 60 by 48,
    // snapped to 72 by 48, not at 100 by 48, as the pointer's move on the screen alone would put it
    expect([place('1').style.left, place('1').style.top]).toEqual(['72px', '48px']);
    // The view moves under the still pointer, which is then at 94 by 58: the box at 84, snapped to 96
    act(() => view.setViewport({ x: 16, y: 0, zoom: 1 }));
    expect([place('1').style.left, place('1').style.top]).toEqual(['96px', '48px']);
    // Released outside the view, its click goes elsewhere
    pointer(window, 'pointerup', 110, 58);
    expect(onBoxMove).toHaveBeenCalledExactlyOnceWith('1', { x: 96, y: 48 });
    act(() => {
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    // and the next click in the view is the user's
    click(box('2'));
    expect(onBoxClick).toHaveBeenCalledExactlyOnceWith('2');
  });

  it("doesn't drag a box from its controls, by another button, or where it's locked", () => {
    const { onBoxMove } = renderEditor();
    const drag = (from: Element, init: MouseEventInit = {}) => {
      pointer(from, 'pointerdown', 10, 10, init);
      pointer(window, 'pointermove', 100, 100);
      pointer(window, 'pointerup', 100, 100);
    };
    drag(box('1').querySelector('button')!);
    drag(box('1').querySelector('input')!);
    drag(box('1'), { button: 2 });
    expect(onBoxMove).not.toHaveBeenCalled();
    renderEditor({ onBoxMove: undefined, onConnect: undefined });
    drag(box('1'));
    expect(onBoxMove).not.toHaveBeenCalled();
    expect(container.querySelector('[data-editable]')).toBeNull();
  });

  it("draws a wire from a handle, and connects it to the other kind's handle it ends at, or within reach", () => {
    const { onConnect, onConnectStart, onConnectEnd } = renderEditor();
    // From an output to an input
    pointer(handle('1', 'source', 'out'), 'pointerdown', 184, 16);
    expect(onConnectStart).toHaveBeenCalledExactlyOnceWith({ box: '1', slot: 'out', type: 'source' });
    expect(drawn()!.getAttribute('d')).toMatch(/^M188,16 .* 188,16$/);
    pointer(window, 'pointermove', 300, 50);
    expect(drawn()!.getAttribute('d')).toMatch(/ 300,50$/);
    pointer(handle('3', 'target', 'b'), 'pointerup', 254, 50);
    expect(onConnect).toHaveBeenCalledExactlyOnceWith({
      source: '1',
      sourceHandle: 'out',
      target: '3',
      targetHandle: 'b',
    });
    expect(onConnectEnd).toHaveBeenCalledOnce();
    expect(drawn()).toBeNull();

    // From an input to an output, which connects the same way round
    pointer(handle('3', 'target', 'a'), 'pointerdown', 254, 38);
    expect(onConnectStart).toHaveBeenLastCalledWith({ box: '3', slot: 'a', type: 'target' });
    pointer(handle('2', 'source', 'out'), 'pointerup', 184, 68);
    expect(onConnect).toHaveBeenLastCalledWith({
      source: '2',
      sourceHandle: 'out',
      target: '3',
      targetHandle: 'a',
    });

    // Near an input, the nearest
    pointer(handle('1', 'source', 'out'), 'pointerdown', 184, 16);
    pointer(window, 'pointerup', 262, 43);
    expect(onConnect).toHaveBeenLastCalledWith({
      source: '1',
      sourceHandle: 'out',
      target: '3',
      targetHandle: 'a',
    });
    expect(onConnect).toHaveBeenCalledTimes(3);

    // Not to a handle of the same kind, nor far from any
    pointer(handle('1', 'source', 'out'), 'pointerdown', 184, 16);
    pointer(handle('3', 'source', 'out'), 'pointerup', 440, 42);
    pointer(handle('1', 'source', 'out'), 'pointerdown', 184, 16);
    pointer(window, 'pointerup', 400, 300);
    expect(onConnect).toHaveBeenCalledTimes(3);
    expect(onConnectEnd).toHaveBeenCalledTimes(5);
    expect(drawn()).toBeNull();
  });

  it('selects a wire by a click, which Delete deletes, unless the key is for text or outside the graph', () => {
    // The read-only view selects none
    render();
    click(wire('1-3').lastElementChild!);
    expect(wire('1-3').hasAttribute('data-selected')).toBe(false);

    const { onWireDelete, onWireClick } = renderEditor();
    click(wire('1-3').lastElementChild!);
    expect(wire('1-3').hasAttribute('data-selected')).toBe(true);
    expect(wire('1-3').getAttribute('aria-label')).toBe('Done wire, selected');
    expect(onWireClick).toHaveBeenCalledWith(WIRES[0]);
    // Not as the user types in a box, or in a control outside the graph
    const input = box('2').querySelector('input')!;
    act(() => input.focus());
    key(input, 'Delete');
    const outside = document.body.appendChild(document.createElement('button'));
    act(() => outside.focus());
    key(outside, 'Backspace');
    expect(onWireDelete).not.toHaveBeenCalled();
    outside.remove();
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    key(document.body, 'Backspace');
    expect(onWireDelete).toHaveBeenCalledExactlyOnceWith(WIRES[0]);
    expect(wire('1-3').hasAttribute('data-selected')).toBe(false);
    key(document.body, 'Delete');
    expect(onWireDelete).toHaveBeenCalledOnce();

    // A click on the pane leaves no wire selected
    click(wire('2-3').lastElementChild!);
    expect(wire('2-3').hasAttribute('data-selected')).toBe(true);
    click(pane());
    expect(wire('2-3').hasAttribute('data-selected')).toBe(false);

    // Nor does a click on a box, or Enter on it, which show its details: Delete then deletes nothing
    click(wire('2-3').lastElementChild!);
    click(box('1'));
    expect(wire('2-3').hasAttribute('data-selected')).toBe(false);
    act(() => box('1').focus());
    key(box('1'), 'Delete');
    click(wire('2-3').lastElementChild!);
    act(() => box('1').focus());
    key(box('1'), 'Enter');
    expect(wire('2-3').hasAttribute('data-selected')).toBe(false);
    key(box('1'), 'Backspace');
    expect(onWireDelete).toHaveBeenCalledOnce();
  });

  it('says where the empty graph was double clicked, which then zooms no more', () => {
    const { view, onPaneDoubleClick } = renderEditor();
    act(() => view.setViewport({ x: 100, y: 50, zoom: 0.5 }));
    const doubleClick = (target: Element) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 300, clientY: 250 })
        );
      });
    doubleClick(pane());
    expect(onPaneDoubleClick).toHaveBeenCalledExactlyOnceWith({
      client: { x: 300, y: 250 },
      flow: { x: 400, y: 400 },
    });
    expectViewport(shown(), { x: 100, y: 50, zoom: 0.5 });
    doubleClick(box('1'));
    expect(onPaneDoubleClick).toHaveBeenCalledOnce();
  });

  it("makes each box a group, whose controls' keys are their own", () => {
    const { onBoxClick } = renderEditor();
    expect(box('1').getAttribute('role')).toBe('group');
    const button = box('1').querySelector('button')!;
    act(() => button.focus());
    key(button, 'Enter');
    key(button, 'ArrowRight');
    expect(onBoxClick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
    // The box's own keys still move the focus
    act(() => box('1').focus());
    key(box('1'), 'ArrowRight');
    expect(document.activeElement).toBe(box('3'));
  });
});
