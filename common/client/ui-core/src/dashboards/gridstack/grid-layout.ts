import type { GridStackOptions, GridStackWidget } from 'gridstack';
import type { ReactNode } from 'react';

import { getSize, type Size } from './gridsize-util.ts';
import { PointerGridEngine } from './pointer-grid-engine.ts';

/** A widget of a grid, with its place in the layout of each size */
export type GridItemWithLayout = {
  children: ReactNode;
  id: string;
  gridId: string;
  layout: Record<Size, { x: number; y: number; h: number; w: number }>;
};

/** A widget's place in a grid, as the grid saves it */
export type SavedGridItem = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  gridId: string;
};

/** The layout size a grid shows: the forced one, or the one its width falls in */
export function layoutSize(gridWidth: number, forcedSize?: Size): Size {
  return forcedSize || getSize(gridWidth);
}

/** How gridstack lays a grid out, in `column` columns */
export function gridOptions(column: number): GridStackOptions {
  return {
    // without gravity, a widget stays where it's dropped, so its drop
    // preview follows the pointer a cell at a time, down too, and nothing
    // else moves up
    mode: 'float',
    engineClass: PointerGridEngine,
    removable: false,
    animate: false,
    acceptWidgets: true,
    column,
    cellHeight: 94,
    margin: 5,
    draggable: { scroll: false },
  };
}

/** The CSS height of a grid's wrapper: the grid's, and the padding below it, once the grid has one */
export function paddedHeight(
  height: number | undefined,
  bottomPadding: number
): string | undefined {
  return height == undefined ? undefined : `${height + bottomPadding}px`;
}

/**
 * The widgets' places to save, read from the grid's items, with gridstack's defaults for what an
 * item leaves out: the first column and row, one cell wide and one high
 */
export function savedItems(
  gridItems: GridStackWidget[],
  gridId: string
): SavedGridItem[] {
  return gridItems.map((item) => {
    return {
      id: item.id!,
      x: item.x || 0,
      y: item.y || 0,
      w: item.w || 1,
      h: item.h || 1,
      gridId,
    };
  });
}

/**
 * What brings the grid in line with the items in the layout of `size`:
 * - `updateItems`, for gridstack's load(): each widget in both, moved to its place in the layout
 *   where it isn't there yet; a widget only in the grid is left out, so load() takes it out;
 * - `addedItems`: the items not in the grid yet, which React has rendered and the grid makes
 *   widgets of.
 */
export function reconcileLayout(
  initItems: GridItemWithLayout[],
  internalItems: GridStackWidget[],
  size: Size
): { updateItems: GridStackWidget[]; addedItems: GridItemWithLayout[] } {
  const initItemsById = initItems.reduce(
    (m: Record<string, GridItemWithLayout>, i) => {
      m[i.id] = i;
      return m;
    },
    {}
  );
  const itemsById = internalItems.reduce(
    (m: Record<string, GridStackWidget>, i) => {
      m[i.id!] = i;
      return m;
    },
    {}
  );
  const addedItems: GridItemWithLayout[] = [];
  const ids = [
    ...new Set([...Object.keys(initItemsById), ...Object.keys(itemsById)]),
  ];
  const updateItems = ids.reduce((arr: GridStackWidget[], id) => {
    const initItem = initItemsById[id];
    const item = itemsById[id];

    if (!initItem) {
      // removed
    } else if (!item) {
      addedItems.push(initItem);
    } else {
      const initItemLayout = initItem.layout[size];
      if (
        (item.x || 0) !== initItemLayout.x ||
        (item.y || 0) !== initItemLayout.y ||
        (item.w || 1) !== initItemLayout.w ||
        (item.h || 1) !== initItemLayout.h
      ) {
        arr.push({
          ...item,
          x: initItemLayout.x,
          y: initItemLayout.y,
          w: initItemLayout.w,
          h: initItemLayout.h,
        });
      } else {
        // no change
        arr.push(item);
      }
    }
    return arr;
  }, []);
  return { updateItems, addedItems };
}
