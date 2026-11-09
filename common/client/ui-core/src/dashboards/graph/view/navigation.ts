// The keyboard's way around our own graph view: from a focused box, the arrow
// keys move to a connected box, right along its wires and left back up them, and up or down to the
// next box in its column, and on to the next column at its end, so that they reach every box.
import type { Rect } from './geometry.ts';

export interface NavBox {
  id: string;
  rect: Rect;
}

interface NavWire {
  source: string;
  target: string;
}

type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export function isArrowKey(key: string): key is ArrowKey {
  return (
    key === 'ArrowLeft' ||
    key === 'ArrowRight' ||
    key === 'ArrowUp' ||
    key === 'ArrowDown'
  );
}

const middle = (rect: Rect) => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

/**
 * The box that `key` moves the focus to from box `from`: right, the box a wire from it leads to,
 * and left, the box a wire into it comes from, the one nearest its level of each; down or up, the
 * next or previous box in `columnOrder`. Undefined where there's none.
 */
export function nextBox(
  from: string,
  key: ArrowKey,
  boxes: NavBox[],
  wires: NavWire[]
): string | undefined {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const current = byId.get(from);
  if (!current) {
    return undefined;
  }
  const at = middle(current.rect);
  const nearest = (candidates: NavBox[], distance: (box: NavBox) => number) =>
    candidates
      .map((box) => ({ box, distance: distance(box) }))
      .sort((a, b) => a.distance - b.distance)[0]?.box.id;

  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const linked = wires
      .filter((wire) =>
        key === 'ArrowRight' ? wire.source === from : wire.target === from
      )
      .map((wire) => byId.get(key === 'ArrowRight' ? wire.target : wire.source))
      .filter((box): box is NavBox => box !== undefined && box.id !== from);
    return nearest(
      linked,
      (box) =>
        Math.abs(middle(box.rect).y - at.y) +
        Math.abs(middle(box.rect).x - at.x) / 1e6
    );
  }
  const order = columnOrder(boxes);
  const next = order[order.indexOf(current) + (key === 'ArrowDown' ? 1 : -1)];
  return next?.id;
}

/**
 * The boxes column by column, from the left, each column from the top. A column starts at the
 * leftmost box not yet in one, and holds the boxes whose middles are within its width. Each box
 * is in one column, so stepping through them reaches every box, wherever it's been put, even one
 * with no wires off the other boxes' columns.
 */
export function columnOrder<Box extends NavBox>(boxes: Box[]): Box[] {
  const byLeft = [...boxes].sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
  const columns: Box[][] = [];
  for (const box of byLeft) {
    const column = columns.at(-1);
    const start = column?.[0]?.rect;
    if (column && start && middle(box.rect).x <= start.x + start.width) {
      column.push(box);
    } else {
      columns.push([box]);
    }
  }
  return columns.flatMap((column) =>
    column.sort((a, b) => middle(a.rect).y - middle(b.rect).y || a.rect.x - b.rect.x)
  );
}
