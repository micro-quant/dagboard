import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

import {
  GRID_STACK_ITEM_CLASS,
  GRID_STACK_ITEM_CONTENT_CLASS,
  itemElementId,
} from './grid-dom.ts';

export type GridItemProps = {
  gridId: string;
  id: string;
  x: number;
  y: number;
  h: number;
  w: number;
  children?: ReactNode;
  onMouseDown?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseUp?: (event: ReactMouseEvent<HTMLDivElement>) => void;
};

/** A widget of a grid, at the place its gs-* attributes give gridstack */
export function GridItem({
  gridId,
  id,
  x,
  y,
  w,
  h,
  children,
  onMouseDown,
  onMouseUp,
}: GridItemProps) {
  return (
    <div
      className={GRID_STACK_ITEM_CLASS}
      id={itemElementId(gridId, id)}
      gs-id={id}
      gs-x={x}
      gs-y={y}
      gs-w={w}
      gs-h={h}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
    >
      <div className={GRID_STACK_ITEM_CONTENT_CLASS}>{children}</div>
    </div>
  );
}
