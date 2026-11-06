// @vitest-environment jsdom
// The grid's elements as gridstack and React leave them in the page
import { GridStack } from 'gridstack';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  gridElementId,
  gridHeight,
  hasPlaceholder,
  itemElementId,
  retrieveGridItemDetails,
  setupDragEvent,
  setupDragIn,
} from './grid-dom.ts';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

// A grid with one item at (2, 3), 4 by 5, and one with no gs-* place
function grid(gridId: string): HTMLElement {
  document.body.innerHTML = `
    <div class="grid-stack" id="${gridElementId(gridId)}">
      <div class="grid-stack-item" id="${itemElementId(gridId, 'a')}" gs-id="a" gs-x="2" gs-y="3" gs-w="4" gs-h="5">
        <div class="grid-stack-item-content">A</div>
      </div>
      <div class="grid-stack-item" id="${itemElementId(gridId, 'b')}" gs-id="b">
        <div class="grid-stack-item-content">B</div>
      </div>
    </div>`;
  return document.getElementById(gridElementId(gridId))!;
}

describe('the elements’ ids', () => {
  test('name the grid, and each item in its grid', () => {
    expect(gridElementId('panel')).toBe('gs-id-panel');
    expect(itemElementId('panel', 'a')).toBe('gs-panel-id-a');
  });
});

describe('gridHeight', () => {
  test('is the height gridstack set on the grid, in pixels', () => {
    const el = document.createElement('div');
    el.style.height = '376px';
    expect(gridHeight(el)).toBe(376);
  });

  test('is none until gridstack sets one, or with no grid', () => {
    expect(gridHeight(document.createElement('div'))).toBeUndefined();
    expect(gridHeight(null)).toBeUndefined();
  });
});

describe('hasPlaceholder', () => {
  test('is whether the grid holds gridstack’s placeholder itself', () => {
    const el = grid('panel');
    expect(hasPlaceholder(el)).toBe(false);
    const placeholder = document.createElement('div');
    placeholder.className = 'grid-stack-placeholder';
    el.querySelector('.grid-stack-item-content')!.append(placeholder);
    expect(hasPlaceholder(el)).toBe(false);
    el.append(placeholder);
    expect(hasPlaceholder(el)).toBe(true);
    expect(hasPlaceholder(undefined)).toBe(false);
  });
});

describe('retrieveGridItemDetails', () => {
  test('reads each item’s place from its gs-* attributes, with gridstack’s defaults', () => {
    grid('panel');
    expect(retrieveGridItemDetails('panel')).toEqual([
      { id: 'a', x: 2, y: 3, w: 4, h: 5 },
      { id: 'b', x: 0, y: 0, w: 1, h: 1 },
    ]);
  });

  test('is empty with no grid in the page', () => {
    expect(retrieveGridItemDetails('none')).toEqual([]);
  });
});

describe('dragging an item into other grids', () => {
  test('drags, from the item itself, a copy of the item’s content, and marks the item', () => {
    grid('panel');
    const dragIn = vi
      .spyOn(GridStack, 'setupDragIn')
      .mockImplementation(() => {});
    setupDragIn('#gs-panel-id-a', () => 'gs-panel-id-a');
    const [selector, options] = dragIn.mock.calls[0]!;
    expect(selector).toBe('#gs-panel-id-a');
    expect(options).toMatchObject({
      handle: '.grid-stack-item',
      appendTo: 'body',
      scroll: false,
    });
    const helper = options?.helper;
    if (typeof helper !== 'function') throw new Error('no helper');
    const dragged = helper(document.body);
    expect(dragged.className).toBe('grid-stack-drag-helper');
    expect(dragged.textContent).toBe('A');
    expect(
      document
        .getElementById('gs-panel-id-a')!
        .classList.contains('gsi-placeholder')
    ).toBe(true);
  });

  test('is set up for each of a grid’s items that has an id', () => {
    const el = grid('panel');
    el.insertAdjacentHTML('beforeend', '<div class="grid-stack-item"></div>');
    const dragIn = vi
      .spyOn(GridStack, 'setupDragIn')
      .mockImplementation(() => {});
    setupDragEvent('panel');
    expect(dragIn.mock.calls.map(([selector]) => selector)).toEqual([
      '#gs-panel-id-a',
      '#gs-panel-id-b',
    ]);
  });
});
