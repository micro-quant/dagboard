import type { ColumnOptions } from 'gridstack';

import 'gridstack/dist/gridstack.css';

import { gridElementId } from './grid-dom.ts';
import { paddedHeight, type GridItemWithLayout } from './grid-layout.ts';
import { GridItem, type GridItemProps } from './GridItem.tsx';
import type { Size } from './gridsize-util.ts';
import { useGridstack } from './useGridstack.ts';

import './react-gridstack.css';

export type { GridItemProps } from './GridItem.tsx';

type ReactGridstackProps = {
  id: string;
  className?: string;
  updateNodes: (size: Size, items: GridItemProps[]) => void;
  items: GridItemWithLayout[];
  disableDrag?: boolean;
  disableResize?: boolean;
  layout?: ColumnOptions;
  gridBottomPadding?: number;
  forcedSize?: Size;
};

/**
 * A gridstack grid of React-rendered widgets, each at its place in the layout of the size the grid
 * shows, in a wrapper as tall as the grid's rows and the padding below them
 */
export function ReactGridstack({
  id: gridId,
  className,
  updateNodes,
  items: initItems,
  disableDrag,
  disableResize,
  forcedSize,
  layout = 'compact',
  gridBottomPadding = 0,
}: ReactGridstackProps) {
  const { wrapperHeight, size, itemMouse } = useGridstack({
    gridId,
    updateNodes,
    initItems,
    disableDrag,
    disableResize,
    forcedSize,
    layout,
  });

  return (
    <div
      className="grid-stack-wrapper"
      style={{ height: paddedHeight(wrapperHeight, gridBottomPadding) }}
    >
      <div
        className={`grid-stack` + (className ? ` ${className}` : '')}
        id={gridElementId(gridId)}
      >
        {initItems.map((item) => (
          <GridItem
            {...item}
            {...item.layout[size]}
            key={item.id}
            onMouseDown={itemMouse.onMouseDown}
            onMouseUp={itemMouse.onMouseUp}
          />
        ))}
      </div>
    </div>
  );
}
