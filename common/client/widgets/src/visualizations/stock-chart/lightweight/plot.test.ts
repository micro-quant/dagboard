import { createChart } from 'lightweight-charts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plotOf } from './plot.ts';

// A fake chart, as Node has no canvas: a left scale 40 pixels wide, and a pane `size` gives
const size = vi.hoisted(() => ({ width: 500, height: 300 }));

vi.mock('lightweight-charts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createChart: () => ({
    priceScale: (id: string) => ({ width: () => (id == 'left' ? 40 : 0) }),
    timeScale: () => ({ width: () => size.width }),
    paneSize: () => size,
  }),
}));

describe("the Stock Chart's plot", () => {
  // each test starts from a laid-out pane, whatever the one before it did to it
  beforeEach(() => {
    size.width = 500;
    size.height = 300;
  });

  it('is right of the left scale, with the space on its right', () => {
    expect(plotOf(createChart('chart'), 600)).toEqual({
      left: 40,
      top: 0,
      width: 500,
      height: 300,
      right: 60,
    });
  });

  it('is none before the chart has laid out its scales', () => {
    size.height = 0;
    expect(plotOf(createChart('chart'), 600)).toBeUndefined();
  });
});
