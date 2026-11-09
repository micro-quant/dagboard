// @vitest-environment jsdom
// A chart's legend: its buttons are at least WCAG's 24 px pointer target tall, as a legend that
// wraps puts their rows only 2 px apart, too close for the spacing exception.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChartLook } from '../chart-theme.ts';
import ChartLegend, { type LegendItem } from './ChartLegend.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#111111'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: false,
  renderer: 'svg',
};

const ITEMS: LegendItem[] = [
  { name: 'Infected so far', color: '#1b7f79', symbol: 'line', shown: true },
  { name: 'Infectious', color: '#5b6fc7', symbol: 'line', shown: false },
];

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('a chart legend', () => {
  it('makes each series button at least 24 px tall', () => {
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(<ChartLegend items={ITEMS} look={LOOK} onToggle={() => {}} />));
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Show Infected so far',
      'Show Infectious',
    ]);
    for (const button of buttons) expect(button.style.minHeight).toBe('24px');
  });
});
