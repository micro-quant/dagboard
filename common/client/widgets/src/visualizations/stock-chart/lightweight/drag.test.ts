// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followDrags } from './drag.ts';

// A plot from 40 to 540 pixels in its container, which jsdom places at the page's left
const PLOT = { left: 40, top: 0, width: 500, height: 300, right: 60 };

describe('a drag across the Stock Chart', () => {
  let container: HTMLDivElement;
  let brushes: ([number, number] | undefined)[];
  let selected: [number, number][];
  let stop: () => void;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    brushes = [];
    selected = [];
    stop = followDrags(container, () => PLOT, {
      brush: (span) => brushes.push(span),
      select: (x1, x2) => selected.push([x1, x2]),
    });
  });

  afterEach(() => {
    stop();
    container.remove();
  });

  // jsdom has no PointerEvent: a mouse event of a pointer's type stands in
  const pointer = (type: string, x: number) =>
    (type == 'pointerdown' ? container : window).dispatchEvent(
      new MouseEvent(type, { clientX: x, button: 0, bubbles: true })
    );

  it('selects the span from right to left, held within the plot', () => {
    pointer('pointerdown', 300);
    pointer('pointermove', 302);
    pointer('pointermove', 600);
    pointer('pointerup', 10);
    expect(brushes).toEqual([undefined, [300, 540], undefined]);
    expect(selected).toEqual([[40, 300]]);
  });

  it('selects nothing for a press without a drag, outside the plot, or cancelled', () => {
    pointer('pointerdown', 300);
    pointer('pointerup', 302);
    pointer('pointerdown', 20);
    pointer('pointerup', 300);
    pointer('pointerdown', 100);
    pointer('pointercancel', 300);
    pointer('pointerup', 300);
    expect(selected).toEqual([]);
  });

  it('follows no drag once stopped', () => {
    stop();
    pointer('pointerdown', 100);
    pointer('pointerup', 300);
    expect(selected).toEqual([]);
  });
});
