import {
  GridStack,
  type ColumnOptions,
  type GridItemHTMLElement,
  type GridStackNode,
  type GridStackWidget,
} from 'gridstack';
import { useEffect, useRef, useState } from 'react';

import { GRID_MOVING_CLASS, settleDrop } from './drag-helper.ts';
import {
  gridElementId,
  gridHeight,
  hasPlaceholder,
  itemElementId,
  retrieveGridItemDetails,
  setupDragEvent,
  setupDragIn,
} from './grid-dom.ts';
import {
  gridOptions,
  layoutSize,
  reconcileLayout,
  savedItems,
  type GridItemWithLayout,
} from './grid-layout.ts';
import type { GridItemProps } from './GridItem.tsx';
import { getColumnCount, type Size } from './gridsize-util.ts';
import { useEdgeScroll } from './useEdgeScroll.ts';

type GridstackOptions = {
  gridId: string;
  updateNodes: (size: Size, items: GridItemProps[]) => void;
  initItems: GridItemWithLayout[];
  disableDrag?: boolean;
  disableResize?: boolean;
  forcedSize?: Size;
  layout: ColumnOptions;
};

/**
 * The gridstack grid of the element with `gridElementId(gridId)`: creates it once its element is
 * in the page, keeps its widgets where the items' layout puts them, turns drag and resize on and
 * off, and tells `updateNodes` where the widgets are after each drag, resize and drop.
 *
 * Returns the wrapper's height, which follows the grid's rows, the layout size the items show, and
 * the handlers of the items' mouse down and up.
 */
export function useGridstack({
  gridId,
  updateNodes,
  initItems,
  disableDrag,
  disableResize,
  forcedSize,
  layout,
}: GridstackOptions) {
  const gridRef = useRef<GridStack | null>(null);
  const [wrapperHeight, setWrapperHeight] = useState<number | undefined>(
    undefined
  );
  const [gridWidth, setGridWidth] = useState<number>(0);
  const disableResizeRef = useRef(disableResize);
  // load() during a drag or resize puts the widget back where it started
  // (gridstack 14), so updateGrid waits for it to end and runs again then
  const skippedUpdateRef = useRef(false);
  const [lastSkippedUpdate, setLastSkippedUpdate] = useState(0);
  const runSkippedUpdate = () => {
    if (skippedUpdateRef.current) {
      skippedUpdateRef.current = false;
      setLastSkippedUpdate((n) => n + 1);
    }
  };

  const { startScrolling, stopScrolling } = useEdgeScroll(gridRef);

  // The grid's handlers are set once, when the grid is created, and gridstack's off() doesn't
  // reliably take a handler off to set a new one, so they call updateParent and updateGrid
  // through this ref, which holds those of the latest props
  const updateNodesRef = useRef({
    updateParent: () => {
      return;
    },
    updateGrid: (_size: Size) => {
      return;
    },
  });

  useEffect(() => {
    updateNodesRef.current = {
      updateParent: () => {
        const gridItems = retrieveGridItemDetails(gridId);
        const size = layoutSize(gridWidth, forcedSize);

        updateNodes(size, savedItems(gridItems, gridId));
      },
      updateGrid: (size: Size) => {
        // gridstack's placeholder is in the grid while a widget drags or
        // resizes in it
        if (hasPlaceholder(gridRef.current?.el)) {
          skippedUpdateRef.current = true;
          return;
        }
        // without their content, which React renders: load() would write it back as text
        const internalItems = (gridRef.current?.save(false) ||
          []) as GridStackWidget[];
        const { updateItems, addedItems } = reconcileLayout(
          initItems,
          internalItems,
          size
        );
        gridRef.current?.load(updateItems);
        addedItems.forEach((item) => {
          const elementId = itemElementId(gridId, item.id);
          setupDragIn(`#${elementId}`, () => elementId);
          gridRef.current?.makeWidget(elementId);
        });
        if (addedItems.length > 0) {
          // this is a hack to make sure if an item was added, we abide by the currently set disabledDrag and disabledResize props
          // without this, if we are in preview mode a newly added item will still be draggable (and maybe resizable)
          gridRef.current?.enableMove(true);
          gridRef.current?.enableResize(true);
          gridRef.current?.enableMove(!disableDrag);
          gridRef.current?.enableResize(!disableResize);
        }
      },
    };
  }, [
    updateNodes,
    gridId,
    initItems,
    forcedSize,
    gridWidth,
    disableDrag,
    disableResize,
  ]);

  useEffect(() => {
    disableResizeRef.current = disableResize;
    if (gridRef.current) {
      if (disableDrag === false) {
        setupDragEvent(gridId);
      }
      gridRef.current.enableResize(!disableResize);
      gridRef.current.enableMove(!disableDrag);
      return;
    }
    const col = getColumnCount(gridWidth, forcedSize);
    setupDragEvent(gridId);

    const gs = GridStack.init(gridOptions(col), `#${gridElementId(gridId)}`);
    if (!gs) {
      return;
    }
    gridRef.current = gs;
    gs.enableResize(!disableResize);
    gs.enableMove(!disableDrag);
    const updateHeight = () => {
      const height = gridHeight(document.getElementById(gridElementId(gridId)));
      if (height != undefined && height != wrapperHeight) {
        setWrapperHeight(height);
      }
    };
    updateHeight();

    gs.on('change', (_event: Event, _items: GridStackNode[]) => {
      updateHeight();
    });
    gs.on('dragstart', (_event: Event, _el: GridItemHTMLElement) => {
      document.documentElement.classList.add(GRID_MOVING_CLASS);
      startScrolling();
    });
    gs.on('drag', (_event: Event, _el: GridItemHTMLElement) => {
      // nothing to do as the widget moves
    });
    gs.on('dragstop', (_event: Event, _el: GridItemHTMLElement) => {
      if (gridRef.current && !disableResizeRef.current) {
        gridRef.current.enableResize(true);
      }
      _el.classList.remove('gsi-placeholder');
      document.documentElement.classList.remove(GRID_MOVING_CLASS);
      settleDrop(_el);
      updateNodesRef.current.updateParent();
      updateHeight();
      stopScrolling();
      runSkippedUpdate();
    });
    gs.on('resize', (_event: Event, _el: GridItemHTMLElement) => {
      updateHeight();
    });
    gs.on('resizestart', (_event: Event, _el: GridItemHTMLElement) => {
      document.documentElement.classList.add(GRID_MOVING_CLASS);
      startScrolling();
    });
    gs.on('resizestop', (_event: Event, _el: GridItemHTMLElement) => {
      document.documentElement.classList.remove(GRID_MOVING_CLASS);
      stopScrolling();
      updateNodesRef.current.updateParent();
      updateHeight();
      runSkippedUpdate();
    });

    gs.on('added', (_event: Event, _items: GridStackNode[]) => {
      updateHeight();
    });

    gs.on('removed', (_event: Event, _items: GridStackNode[]) => {
      updateHeight();
      stopScrolling();
      runSkippedUpdate();
    });
    gs.on(
      'dropped',
      (
        _event: Event,
        _previousWidget: GridStackNode | undefined,
        _newWidget: GridStackNode
      ) => {
        updateNodesRef.current.updateParent();
        updateNodesRef.current.updateGrid(
          layoutSize(gridRef.current?.el.clientWidth || 0, forcedSize)
        );
        updateHeight();
      }
    );
  }, [
    gridId,
    disableDrag,
    disableResize,
    wrapperHeight,
    forcedSize,
    gridWidth,
  ]);

  // The grid sets its own height as its rows change, and its wrapper takes it: also when a new
  // layout size loads other rows, which gridstack lays out without any event. Not while a widget
  // drags or resizes, though: a dragged widget's grid grows a row at a time ahead of its drop
  // preview, and a wrapper that followed it would push the panels below away from the pointer, so
  // the widget could never reach them. The wrappers take their grids' heights once it's dropped,
  // and a resize sets its own grid's as it goes.
  useEffect(() => {
    const el = gridRef.current?.el;
    if (!el) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (document.documentElement.classList.contains(GRID_MOVING_CLASS)) {
        return;
      }
      const height = gridHeight(el);
      if (height != undefined) {
        setWrapperHeight(height);
      }
    });
    observer.observe(el, { attributes: true, attributeFilter: ['style'] });
    // for the end of a drag or resize, which takes the class off the page
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => {
      observer.disconnect();
    };
  }, [gridId]);

  useEffect(() => {
    updateNodesRef.current.updateGrid(layoutSize(gridWidth, forcedSize));
  }, [initItems, gridId, forcedSize, gridWidth, lastSkippedUpdate]);

  useEffect(() => {
    const resizeGrid = () => {
      if (gridRef.current !== null) {
        const gs = gridRef.current;
        const col = getColumnCount(gridWidth, forcedSize);
        const currentCol = gs.getColumn();
        if (currentCol !== col) {
          gs.column(col, 'none');
          updateNodesRef.current.updateGrid(layoutSize(gridWidth, forcedSize));
        }
      }
    };
    resizeGrid();
    window.addEventListener('resize', resizeGrid);
    return () => {
      window.removeEventListener('resize', resizeGrid);
    };
  }, [layout, forcedSize, gridWidth]);

  useEffect(() => {
    const width = gridRef.current?.el.clientWidth;
    if (width != undefined && width != gridWidth) {
      setGridWidth(width);
    }
  }, [gridWidth]);

  const itemMouse = {
    onMouseDown: () => {
      if (gridRef.current && !disableResize) {
        gridRef.current.enableResize(false);
      }
    },
    onMouseUp: () => {
      // onDragStart gridstack will remove the element and this event so it doesnt actually get fired
      // to work around we enable the resize on the gridstack managed drag stop event
      if (gridRef.current && !disableResize) {
        gridRef.current.enableResize(true);
      }
    },
  };

  return {
    wrapperHeight,
    size: layoutSize(gridWidth, forcedSize),
    itemMouse,
  };
}
