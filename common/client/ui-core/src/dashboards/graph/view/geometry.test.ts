// Our own graph view's geometry and wires give what React Flow 11's did, so
// the view fits and draws the graph as React Flow's did: the values below are React Flow 11's.
import { describe, expect, it } from 'vitest';

import {
  boundsOf,
  FIT_MAX_ZOOM,
  MIN_ZOOM,
  panToShow,
  screenToFlow,
  viewportForBounds,
  visibleRect,
} from './geometry.ts';
import { nextBox, type NavBox } from './navigation.ts';
import { sourceAnchor, targetAnchor, wirePath } from './wires.ts';

describe("the view's geometry", () => {
  it('fits bounds as React Flow does: in the middle, with room around, within the zoom range', () => {
    // React Flow's getViewportForBounds, between the zooms, with a tenth around
    const cases = [
      [
        { x: 0, y: 0, width: 600, height: 300 },
        1000,
        400,
        { x: 140, y: 20, zoom: 1.2 },
      ],
      [
        { x: -120, y: 40, width: 2400, height: 900 },
        800,
        600,
        { x: 72.72727272727269, y: 151.5151515151515, zoom: 0.30303030303030304 },
      ],
      // Small, so the zoom stops at its most, and large, at its least
      [
        { x: 10, y: 10, width: 100, height: 40 },
        1200,
        800,
        { x: 528, y: 364, zoom: 1.2 },
      ],
      [
        { x: 0, y: 0, width: 20000, height: 9000 },
        640,
        360,
        { x: -1680, y: -720, zoom: 0.2 },
      ],
    ] as const;
    for (const [bounds, width, height, expected] of cases) {
      const viewport = viewportForBounds(bounds, width, height);
      expect(viewport.x).toBeCloseTo(expected.x, 9);
      expect(viewport.y).toBeCloseTo(expected.y, 9);
      expect(viewport.zoom).toBeCloseTo(expected.zoom, 9);
    }
    expect(
      viewportForBounds({ x: 10, y: 10, width: 100, height: 40 }, 1200, 800)
        .zoom
    ).toBe(FIT_MAX_ZOOM);
    expect(
      viewportForBounds({ x: 0, y: 0, width: 20000, height: 9000 }, 640, 360)
        .zoom
    ).toBe(MIN_ZOOM);
  });

  it('has the bounds of rectangles, and none of no rectangles', () => {
    expect(
      boundsOf([
        { x: 10, y: 20, width: 100, height: 50 },
        { x: -5, y: 60, width: 40, height: 40 },
      ])
    ).toEqual({ x: -5, y: 20, width: 115, height: 80 });
    expect(boundsOf([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('turns a point on the screen into one of the flow, and says what the pane shows', () => {
    const viewport = { x: 40, y: -20, zoom: 0.5 };
    expect(screenToFlow({ x: 240, y: 180 }, { x: 100, y: 100 }, viewport)).toEqual(
      { x: 200, y: 200 }
    );
    expect(visibleRect(viewport, 400, 300)).toEqual({
      x: -80,
      y: 40,
      width: 800,
      height: 600,
    });
  });

  it('brings a rectangle into view at the same zoom, moving no more than that takes', () => {
    const viewport = { x: 0, y: 0, zoom: 1 };
    // In view already
    expect(
      panToShow({ x: 100, y: 100, width: 50, height: 20 }, viewport, 400, 300, 16)
    ).toEqual(viewport);
    // Past the right and the bottom: up to the margin
    expect(
      panToShow({ x: 380, y: 290, width: 50, height: 20 }, viewport, 400, 300, 16)
    ).toEqual({ x: -46, y: -26, zoom: 1 });
    // Past the left: its start at the margin
    expect(
      panToShow({ x: -100, y: 100, width: 50, height: 20 }, viewport, 400, 300, 16)
    ).toEqual({ x: 116, y: 0, zoom: 1 });
  });
});

describe("the view's wires", () => {
  it("draw React Flow's Bézier from an output on the right to an input on the left", () => {
    // React Flow's getBezierPath, from the right to the left
    const pairs = [
      [{ x: 100, y: 40 }, { x: 300, y: 120 }, 'M100,40 C200,40 200,120 300,120'],
      // Back to the left, where the curve loops out
      [
        { x: 300, y: 40 },
        { x: 100, y: 200 },
        'M300,40 C388.3883476483185,40 11.611652351681556,200 100,200',
      ],
    ] as const;
    for (const [source, target, path] of pairs) {
      expect(wirePath(source, target).replace(/\s+/g, ' ')).toBe(path);
    }
  });

  it("meet their boxes at the outer edges of the handles' dots", () => {
    const box = { x: 100, y: 50, width: 248, height: 100 };
    expect(sourceAnchor(box, 67)).toEqual({ x: 352, y: 117 });
    expect(targetAnchor(box, 67)).toEqual({ x: 96, y: 117 });
  });
});

describe("the keys' way around the boxes", () => {
  // 1 and 2 feed 3, which feeds 4; 1 is above 2 in the first column
  const boxes: NavBox[] = [
    { id: '1', rect: { x: 0, y: 0, width: 100, height: 30 } },
    { id: '2', rect: { x: 0, y: 100, width: 100, height: 30 } },
    { id: '3', rect: { x: 200, y: 60, width: 100, height: 30 } },
    { id: '4', rect: { x: 400, y: 60, width: 100, height: 30 } },
  ];
  const wires = [
    { source: '1', target: '3' },
    { source: '2', target: '3' },
    { source: '3', target: '4' },
  ];

  it('go right along the wires, and left back up them, to the box nearest its level', () => {
    expect(nextBox('1', 'ArrowRight', boxes, wires)).toBe('3');
    expect(nextBox('3', 'ArrowRight', boxes, wires)).toBe('4');
    expect(nextBox('4', 'ArrowRight', boxes, wires)).toBeUndefined();
    expect(nextBox('3', 'ArrowLeft', boxes, wires)).toBe('2');
    expect(nextBox('1', 'ArrowLeft', boxes, wires)).toBeUndefined();
  });

  it("go up and down a column, and on to the next column's top or the previous one's bottom", () => {
    expect(nextBox('1', 'ArrowDown', boxes, wires)).toBe('2');
    expect(nextBox('2', 'ArrowUp', boxes, wires)).toBe('1');
    expect(nextBox('2', 'ArrowDown', boxes, wires)).toBe('3');
    expect(nextBox('3', 'ArrowUp', boxes, wires)).toBe('2');
    expect(nextBox('4', 'ArrowDown', boxes, wires)).toBeUndefined();
    expect(nextBox('1', 'ArrowUp', boxes, wires)).toBeUndefined();
  });

  it('reach every box with up and down, even one with no wires off the columns', () => {
    // 5 has no wires, between the first column and 3's, at neither's level
    const placed: NavBox[] = [
      ...boxes,
      { id: '5', rect: { x: 120, y: 200, width: 100, height: 30 } },
    ];
    const reached = new Set(['1']);
    for (let at: string | undefined = '1'; at !== undefined; ) {
      at = nextBox(at, 'ArrowDown', placed, wires);
      if (at !== undefined) {
        reached.add(at);
      }
    }
    expect([...reached].sort()).toEqual(['1', '2', '3', '4', '5']);
    expect(nextBox('2', 'ArrowDown', placed, wires)).toBe('5');
    expect(nextBox('5', 'ArrowDown', placed, wires)).toBe('3');
    expect(nextBox('3', 'ArrowUp', placed, wires)).toBe('5');
  });
});
