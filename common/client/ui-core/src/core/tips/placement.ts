// Where a first-use tip goes, beside its anchor, where it covers no result and no
// drawer.

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Placement {
  top: number;
  left: number;
  width: number;
}

/** The popover's width, its distance from its anchor and from the window's edges */
export const TIP_WIDTH = 320;
const GAP = 10;
/** The popover's least distance from the window's edges */
export const EDGE = 16;
// What a tip inside its anchor leaves clear at the anchor's end, as for the input panel's Refresh
const CORNER = 48;

/** What a tip mustn't cover: the dagboard's results, its viz widgets, and the graph's boxes */
const RESULTS = '[data-tour^="viz-widget-"], [data-tour="graph-node"]';

/** Where the results are on screen */
export function resultBoxes(): Box[] {
  return [...document.querySelectorAll<HTMLElement>(RESULTS)].map((element) =>
    element.getBoundingClientRect()
  );
}

/** The shell's drawers: the menu and the assistant's panel */
const DRAWERS = '[data-drawer]';

const holds = (outer: Box, inner: Box) => {
  const x = inner.left + inner.width / 2;
  const y = inner.top + inner.height / 2;
  return (
    x >= outer.left &&
    x <= outer.left + outer.width &&
    y >= outer.top &&
    y <= outer.top + outer.height
  );
};

/**
 * Where the drawers that are out are on screen, but the one `anchor` is in, which a tip mustn't
 * cover either: the dagboard's + is at the page's end, beside the assistant's panel, whose Review
 * and import its tip covered
 */
export function drawerBoxes(anchor: Box): Box[] {
  return [...document.querySelectorAll<HTMLElement>(DRAWERS)]
    .filter((drawer) => !drawer.inert)
    .map((drawer) => drawer.getBoundingClientRect())
    .filter((drawer) => !holds(drawer, anchor));
}

const overlap = (a: Box, b: Box): number =>
  Math.max(
    0,
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  ) *
  Math.max(
    0,
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  );

/**
 * Where the popover goes, `height` high: inside a tall anchor, such as the code editor, at its top,
 * or higher where that would take it past the window's bottom;
 * else below an anchor in the top half of the window and above one in the bottom half, or failing
 * that on the other side, at its right or at its left, and last inside a wide anchor, such as the
 * input panel, at its top and its end, clear of its corner. Of these, the first that stays inside
 * the window and covers none of `results`, the dagboard's results and the drawers, else the one
 * inside the window that covers the least of them.
 */
export function placeTip(
  anchor: Box,
  height: number,
  results: Box[],
  window: { width: number; height: number }
): Placement {
  const width = Math.min(TIP_WIDTH, window.width - 2 * EDGE);
  const clamp = (value: number, max: number) =>
    Math.max(EDGE, Math.min(value, max - EDGE));
  const clampLeft = (left: number) => clamp(left, window.width - width);
  const clampTop = (top: number) => clamp(top, window.height - height);
  if (anchor.height > window.height * 0.4) {
    return {
      width,
      top: clampTop(Math.max(anchor.top, EDGE) + GAP),
      left: clampLeft(anchor.left + GAP),
    };
  }

  const centred = clampLeft(anchor.left + anchor.width / 2 - width / 2);
  const below = { width, top: anchor.top + anchor.height + GAP, left: centred };
  const above = { width, top: anchor.top - GAP - height, left: centred };
  const level = clampTop(anchor.top);
  const right = { width, top: level, left: anchor.left + anchor.width + GAP };
  const left = { width, top: level, left: anchor.left - GAP - width };
  const inside = {
    width,
    top: anchor.top + GAP,
    left: anchor.left + anchor.width - CORNER - width,
  };
  const wide = anchor.width >= width + CORNER + GAP;
  const topHalf = anchor.top + anchor.height / 2 < window.height / 2;
  const candidates = [
    ...(topHalf ? [below, above] : [above, below]),
    right,
    left,
    ...(wide ? [inside] : []),
  ];

  const fits = candidates.filter(
    (p) =>
      p.top >= EDGE &&
      p.left >= EDGE &&
      p.top + height <= window.height - EDGE &&
      p.left + width <= window.width - EDGE
  );
  const covered = (p: Placement) =>
    results.reduce((sum, result) => sum + overlap({ ...p, height }, result), 0);
  const best = fits.reduce<{ place: Placement; covers: number } | undefined>(
    (best, place) => {
      const covers = covered(place);
      return best === undefined || covers < best.covers
        ? { place, covers }
        : best;
    },
    undefined
  );
  // A window too small for any keeps it beside the anchor, inside the window as far as it goes
  const fallback = candidates[0]!;
  return best?.place ?? { ...fallback, top: clampTop(fallback.top) };
}

/** The narrowest a popover gets beside a box, such as the first-app tutorial's beside a dialog */
export const BESIDE_MIN_WIDTH = 200;

/**
 * Where a popover `height` high goes beside `outer`, a box its anchor is in, such as a dialog,
 * where it covers none of it: on the side of it with more room, level with the anchor, and as
 * narrow as that side needs, down to BESIDE_MIN_WIDTH. Undefined when neither side has room.
 */
export function placeBeside(
  anchor: Box,
  outer: Box,
  height: number,
  window: { width: number; height: number }
): Placement | undefined {
  const right = window.width - (outer.left + outer.width) - GAP - EDGE;
  const left = outer.left - GAP - EDGE;
  const width = Math.min(TIP_WIDTH, Math.max(right, left));
  if (width < BESIDE_MIN_WIDTH) {
    return undefined;
  }
  return {
    width,
    top: Math.max(EDGE, Math.min(anchor.top, window.height - EDGE - height)),
    left:
      right >= left ? outer.left + outer.width + GAP : outer.left - GAP - width,
  };
}
