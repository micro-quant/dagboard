// @vitest-environment jsdom
// A brick page's chart that throws while drawing shows "Couldn't draw the chart", and a screen
// reader is told so from the outputs' polite status region, once while it stays crashed, and again
// once it has drawn and crashed again.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CRASH_WINDOW_MS, useCrashReport } from '../../core/common/crash-batch.ts';
import { CrashStatus } from '../../core/common/CrashStatus.tsx';
import { describeChartCrashes } from './OutputsSection.tsx';
import { VisualizationErrorBoundary } from './VisualizationErrorBoundary.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

// The outputs whose charts throw as they draw
const broken = new Set<string>();

function Chart({ name }: { name: string }) {
  if (broken.has(name)) throw new Error(`${name} can't draw`);
  return <span>{name} drawn</span>;
}

/** An output's chart in its boundary, as the brick page's Run panel draws it. */
function Output({ name, resetKey }: { name: string; resetKey: number }) {
  const crash = useCrashReport(name);
  return (
    <VisualizationErrorBoundary
      resetKey={resetKey}
      onCatch={crash.crashed}
      onRecover={crash.recovered}
    >
      <Chart name={name} />
    </VisualizationErrorBoundary>
  );
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // React logs each error a boundary catches, and the boundary warns of it
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  broken.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Draws the outputs' charts, by their names, for the run `resetKey`. */
function draw(names: string[], resetKey = 0) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <CrashStatus describe={describeChartCrashes} testId="brick-chart-crashes">
            {names.map((name) => (
              <Output key={name} name={name} resetKey={resetKey} />
            ))}
          </CrashStatus>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const status = () =>
  container.querySelector('[data-testid="brick-chart-crashes"]')!;

describe("a brick page's chart that can't be drawn", () => {
  it("is said by its output's name, once its window has passed", () => {
    broken.add('prices');
    draw(['prices']);
    expect(container.textContent).toContain("Couldn't draw the chart");
    expect(status().getAttribute('role')).toBe('status');
    expect(status().textContent).toBe('');
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("Couldn't draw the chart of prices.");
  });

  it('is said with the other outputs whose charts crash with it, in one message', () => {
    broken.add('prices').add('macd');
    draw(['prices', 'volume', 'macd']);
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("2 charts couldn't be drawn: prices, macd.");
  });

  it('is not said again while it stays crashed, and is once it has drawn and crashed again', () => {
    broken.add('prices');
    draw(['prices'], 1);
    wait(CRASH_WINDOW_MS);
    const said = status().firstElementChild;
    draw(['prices'], 1);
    wait(CRASH_WINDOW_MS);
    expect(status().firstElementChild).toBe(said);

    broken.delete('prices');
    draw(['prices'], 2);
    expect(container.textContent).toContain('prices drawn');
    wait(CRASH_WINDOW_MS);
    broken.add('prices');
    draw(['prices'], 3);
    wait(CRASH_WINDOW_MS);
    expect(status().firstElementChild).not.toBe(said);
    expect(status().textContent).toBe("Couldn't draw the chart of prices.");
  });

  it("is said as the chart's when its output has no name", () => {
    expect(describeChartCrashes([''])).toBe("Couldn't draw the chart.");
  });
});
