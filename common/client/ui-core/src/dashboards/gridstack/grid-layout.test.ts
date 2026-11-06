import type { GridStackWidget } from 'gridstack';
import { describe, expect, test } from 'vitest';

import {
  gridOptions,
  layoutSize,
  paddedHeight,
  reconcileLayout,
  savedItems,
  type GridItemWithLayout,
} from './grid-layout.ts';
import { PointerGridEngine } from './pointer-grid-engine.ts';

const place = (x: number, y: number, w = 2, h = 2) => ({ x, y, w, h });

// An item at `lg` in the layout of each size, and at `xl` in the extra-large one
function item(
  id: string,
  lg: ReturnType<typeof place>,
  xl = lg
): GridItemWithLayout {
  return {
    id,
    gridId: 'panel',
    children: null,
    layout: { xs: lg, sm: lg, md: lg, lg, xl, report: lg },
  };
}

describe('layoutSize', () => {
  test('is the size the grid’s width falls in', () => {
    expect(layoutSize(480)).toBe('xs');
    expect(layoutSize(1000)).toBe('lg');
    expect(layoutSize(5000)).toBe('xl');
  });

  test('is the forced size whatever the width', () => {
    expect(layoutSize(480, 'report')).toBe('report');
  });
});

describe('gridOptions', () => {
  test('float the widgets, in the given columns, with the pointer’s engine, 94 px rows and 5 px margins', () => {
    expect(gridOptions(12)).toEqual({
      mode: 'float',
      engineClass: PointerGridEngine,
      removable: false,
      animate: false,
      acceptWidgets: true,
      column: 12,
      cellHeight: 94,
      margin: 5,
      draggable: { scroll: false },
    });
  });
});

describe('paddedHeight', () => {
  test('is the grid’s height and the padding below it, in pixels', () => {
    expect(paddedHeight(376, 20)).toBe('396px');
    expect(paddedHeight(0, 0)).toBe('0px');
  });

  test('is none until the grid has a height', () => {
    expect(paddedHeight(undefined, 20)).toBeUndefined();
  });
});

describe('savedItems', () => {
  test('are the widgets’ places in the grid', () => {
    expect(savedItems([{ id: 'a', x: 2, y: 3, w: 4, h: 5 }], 'panel')).toEqual([
      { id: 'a', x: 2, y: 3, w: 4, h: 5, gridId: 'panel' },
    ]);
  });

  test('take the first column and row, and one cell, for what an item leaves out', () => {
    expect(savedItems([{ id: 'a' }], 'panel')).toEqual([
      { id: 'a', x: 0, y: 0, w: 1, h: 1, gridId: 'panel' },
    ]);
  });
});

describe('reconcileLayout', () => {
  test('keeps a widget already at its place in the layout', () => {
    const inGrid: GridStackWidget = { id: 'a', x: 0, y: 0, w: 2, h: 2 };
    const { updateItems, addedItems } = reconcileLayout(
      [item('a', place(0, 0))],
      [inGrid],
      'lg'
    );
    expect(updateItems).toEqual([inGrid]);
    expect(updateItems[0]).toBe(inGrid);
    expect(addedItems).toEqual([]);
  });

  test('moves a widget to its place in the layout of the size, keeping its other fields', () => {
    const { updateItems } = reconcileLayout(
      [item('a', place(0, 0), place(4, 1, 3, 2))],
      [{ id: 'a', x: 0, y: 0, w: 2, h: 2, minW: 1 }],
      'xl'
    );
    expect(updateItems).toEqual([{ id: 'a', x: 4, y: 1, w: 3, h: 2, minW: 1 }]);
  });

  test('reads a place the grid leaves out as the first column and row, and one cell', () => {
    const inGrid: GridStackWidget = { id: 'a' };
    const { updateItems } = reconcileLayout(
      [item('a', place(0, 0, 1, 1))],
      [inGrid],
      'lg'
    );
    expect(updateItems[0]).toBe(inGrid);
  });

  test('adds the items not in the grid yet, and leaves them out of what it loads', () => {
    const b = item('b', place(2, 0));
    const { updateItems, addedItems } = reconcileLayout(
      [item('a', place(0, 0)), b],
      [{ id: 'a', x: 0, y: 0, w: 2, h: 2 }],
      'lg'
    );
    expect(updateItems.map((i) => i.id)).toEqual(['a']);
    expect(addedItems).toEqual([b]);
  });

  test('leaves out a widget no longer in the items, so loading takes it out of the grid', () => {
    const { updateItems, addedItems } = reconcileLayout(
      [item('a', place(0, 0))],
      [
        { id: 'a', x: 0, y: 0, w: 2, h: 2 },
        { id: 'gone', x: 2, y: 0, w: 2, h: 2 },
      ],
      'lg'
    );
    expect(updateItems.map((i) => i.id)).toEqual(['a']);
    expect(addedItems).toEqual([]);
  });
});
