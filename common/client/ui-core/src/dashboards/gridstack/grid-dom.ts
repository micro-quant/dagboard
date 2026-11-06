import { GridStack, type GridStackWidget } from 'gridstack';

import { dragHelper } from './drag-helper.ts';

export const GRID_STACK_ITEM_CONTENT_CLASS = 'grid-stack-item-content';
export const GRID_STACK_ITEM_CLASS = 'grid-stack-item';

/** The id of a grid's element */
export function gridElementId(gridId: string): string {
  return `gs-id-${gridId}`;
}

/** The id of a grid item's element */
export function itemElementId(gridId: string, id: string): string {
  return `gs-${gridId}-id-${id}`;
}

/** The height in pixels gridstack gives its grid, which is its rows', if it gave one */
export function gridHeight(el: HTMLElement | null): number | undefined {
  const height = el?.style.getPropertyValue('height');
  return height ? parseInt(height) : undefined;
}

/** Whether gridstack's placeholder is in the grid, as it is while a widget drags or resizes in it */
export function hasPlaceholder(el: HTMLElement | undefined): boolean {
  return Boolean(el?.querySelector(':scope > .grid-stack-placeholder'));
}

/**
 * used instead of (new GridStack()).save() b/c this function doesn't always return the latest values
 * namely, this returns wrong values when resizing and after (new GridStack()).columns(col) is called
 */
export function retrieveGridItemDetails(gridId: string): GridStackWidget[] {
  const grid = document.getElementById(gridElementId(gridId));
  return Array.from(grid?.getElementsByClassName('grid-stack-item') || []).map(
    (el) => {
      return {
        id: el.getAttribute('gs-id')!,
        x: parseInt(el.getAttribute('gs-x') || '0'),
        y: parseInt(el.getAttribute('gs-y') || '0'),
        w: parseInt(el.getAttribute('gs-w') || '1'),
        h: parseInt(el.getAttribute('gs-h') || '1'),
      };
    }
  );
}

/**
 * Lets the grid items that `selector` finds drag into other grids, dragged as `dragHelper`'s copy
 * of the content of the item whose id `elementId` gives as the drag starts
 */
export function setupDragIn(selector: string, elementId: () => string) {
  GridStack.setupDragIn(selector, {
    handle: `.${GRID_STACK_ITEM_CLASS}`,
    appendTo: 'body',
    helper() {
      // the item is found by its id: the event gridstack passes to helper(event) doesn't name it
      // reliably
      const gsItem = document.getElementById(elementId())!;
      gsItem.classList.add('gsi-placeholder');
      const gsItemContent = gsItem.querySelector(
        `.${GRID_STACK_ITEM_CONTENT_CLASS}`
      ) as HTMLElement;
      return dragHelper(gsItem, gsItemContent);
    },
    scroll: false,
  });
}

/** Lets each item of a grid that has an id drag into other grids */
export function setupDragEvent(gridId: string) {
  const gridItems =
    document
      .getElementById(gridElementId(gridId))
      ?.getElementsByClassName('grid-stack-item') || [];
  for (let i = 0; i < gridItems.length; i++) {
    const gridItem = gridItems[i]!;
    if (
      gridItem.id === '' ||
      gridItem.id === undefined ||
      gridItem.id === null
    ) {
      continue;
    }
    setupDragIn(`#${gridItem.id}`, () => gridItem.id);
  }
}
