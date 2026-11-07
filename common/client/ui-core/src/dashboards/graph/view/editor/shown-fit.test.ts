// Show in graph's fit in the graph editor: when it fits again, and the room it fits the boxes in,
// beside the run details' panel.
import { describe, expect, it } from 'vitest';

import type { ViewBox } from '../view-types.ts';
import { SHOWN_MIN_ROOM, shownFitWidth, shownSizes } from './shown-fit.ts';

const box = (id: string, width: number, height: number): ViewBox => ({
  id,
  rect: { x: 0, y: 0, width, height },
  color: 'gray',
});
const BY_ID = new Map([
  ['1', box('1', 200, 120)],
  ['2', box('2', 180, 96)],
]);

describe("Show in graph's fit", () => {
  it('names the sizes of the boxes it fits and of the pane, and an unmeasured box', () => {
    expect(shownSizes([2, 1, 9], BY_ID, { width: 800, height: 500 })).toBe(
      '180x96 200x120 undefinedxundefined 800x500'
    );
    expect(shownSizes(undefined, BY_ID, { width: 0, height: 0 })).toBe('0x0');
  });

  it('fits the whole pane while the run details are closed', () => {
    expect(shownFitWidth(800, { left: 0, right: 800 }, false, 1000, 620)).toBe(
      800
    );
    expect(shownFitWidth(800, undefined, true, 1000, 620)).toBe(800);
  });

  it("fits the room the run details leave beside them, at the window's right", () => {
    // The panel covers from 380 to 1000, so 380 of a pane from 0 to 1000
    expect(shownFitWidth(1000, { left: 0, right: 1000 }, true, 1000, 620)).toBe(
      380
    );
    // A pane left of the panel isn't covered
    expect(shownFitWidth(300, { left: 0, right: 300 }, true, 1000, 620)).toBe(
      300
    );
  });

  it('fits the whole pane where the room beside the run details is too narrow', () => {
    // The panel covers the whole of a narrow window
    expect(shownFitWidth(500, { left: 0, right: 500 }, true, 500, 620)).toBe(
      500
    );
    // Just under the least room, and at it
    const width = 620 + SHOWN_MIN_ROOM;
    expect(
      shownFitWidth(
        width - 1,
        { left: 0, right: width - 1 },
        true,
        width - 1,
        620
      )
    ).toBe(width - 1);
    expect(
      shownFitWidth(width, { left: 0, right: width }, true, width, 620)
    ).toBe(SHOWN_MIN_ROOM);
  });
});
