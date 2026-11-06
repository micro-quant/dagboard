import { describe, expect, it } from 'vitest';
import type { ChartLook } from '../../../shared/chart-theme.ts';
import { legendOf } from './legend.ts';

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

describe("the Stock Chart's legend", () => {
  it('lists the candles in the rising color, then the lines in the palette after them', () => {
    const candles = [{ name: 'A', data: [] }, { name: 'B', data: [] }];
    const lines = [{ name: 'A.sma', data: [] }, { name: 'B.sma', data: [] }];
    expect(legendOf(candles, lines, LOOK, new Set(['B']))).toEqual([
      { name: 'A', color: '#00aa00', symbol: 'rect', shown: true },
      { name: 'B', color: '#00aa00', symbol: 'rect', shown: false },
      { name: 'A.sma', color: '#333333', symbol: 'line', shown: true },
      { name: 'B.sma', color: '#111111', symbol: 'line', shown: true },
    ]);
  });
});
