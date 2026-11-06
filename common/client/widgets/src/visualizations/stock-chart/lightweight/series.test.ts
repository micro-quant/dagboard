import {
  createChart,
  type ISeriesApi,
  type SeriesType,
} from 'lightweight-charts';
import { describe, expect, it, vi } from 'vitest';
import type { ChartLook } from '../../../shared/chart-theme.ts';
import { yAxesOf } from '../../../shared/utils/highcharts-config.ts';
import { drawSeries } from './series.ts';

// Lightweight Charts draws on a canvas, which Node hasn't: a fake chart keeps what it was given
const { added, stretched, applied } = vi.hoisted(() => {
  const added: { options: Record<string, unknown>; pane?: number }[] = [];
  const stretched: number[] = [];
  const applied: unknown[] = [];
  return { added, stretched, applied };
});

vi.mock('lightweight-charts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createChart: () => ({
    addSeries: (_type: unknown, options: Record<string, unknown>, pane?: number) => {
      added.push({ options, pane });
      return { setData: () => {} };
    },
    applyOptions: (options: unknown) => applied.push(options),
    panes: () =>
      [0, 1].map(() => ({
        setStretchFactor: (factor: number) => stretched.push(factor),
      })),
  }),
}));

const LOOK: ChartLook = {
  colors: ['#111111', '#222222', '#333333'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: '#00aa00', upLine: '#008800', down: '#aa0000', downLine: '#880000' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

const DAY = 86_400_000;

describe("the Stock Chart's series", () => {
  it('draws the lines in a pane below, at their axes\' heights, each shown as asked and kept by its name', () => {
    const drawn = new Map<string, ISeriesApi<SeriesType>>();
    drawSeries(
      createChart('chart'),
      {
        candles: [{ name: 'A', data: [[DAY, 1, 4, 0.5, 3]] }],
        lines: [{ name: 'MACD', data: [[DAY, 0.2]] }],
        axes: yAxesOf({ yAxis: [{ height: '70%' }, { top: '72%', height: '28%' }] }),
        linesOn: 'pane',
      },
      LOOK,
      (ms) => ms,
      (name) => name != 'MACD',
      drawn
    );
    expect(added[0]).toMatchObject({ options: { title: '', visible: true, upColor: '#00aa00' } });
    expect(added[1]).toMatchObject({
      options: { title: 'MACD', visible: false, color: '#222222', priceScaleId: 'right' },
      pane: 1,
    });
    expect(stretched).toEqual([70, 28]);
    expect(applied).toEqual([]);
    expect([...drawn.keys()]).toEqual(['A', 'MACD']);
  });
});
