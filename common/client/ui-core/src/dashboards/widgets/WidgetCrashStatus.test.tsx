// @vitest-environment jsdom
// A widget that throws while drawing shows "Couldn't draw the widget", and a screen reader is told
// so from a polite status region: the widgets that crash together in one message, by their labels,
// each once while it stays crashed, again once it has drawn and crashed again, and after the run's
// own status while a run is on.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { WidgetNodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CRASH_WINDOW_MS } from '../../core/common/crash-batch.ts';
import { WidgetComponent } from './WidgetComponent.tsx';
import { describeWidgetCrashes, WidgetCrashStatus } from './WidgetCrashStatus.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The dagboard's run: null for none, else whether it has ended
let run: { outcome?: string } | null = null;
vi.mock('../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector({ isRootDagboard: true, inspect: () => {}, run }),
}));
vi.mock('../edit-mode/useIsLayoutMode.ts', () => ({
  useIsLayoutMode: () => false,
}));
// The labels of the widgets that throw as they draw
const broken = new Set<string>();
vi.mock('./widgetRegistry.ts', () => ({
  useWidgetRegistry: () => ({
    get: () => ({
      config: { kind: 'visualization', inputs: [] },
      Component: ({ label }: { label: string }) => {
        if (broken.has(label)) throw new Error(`${label} can't draw`);
        return <span>{label} drawn</span>;
      },
    }),
  }),
}));
// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

const widget = (label: string) =>
  ({
    type: 'vizWidget',
    subType: 'Line Chart',
    label,
    settings: [],
    inputs: [],
    outputs: [],
  }) as unknown as WidgetNodeType;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // React logs each error a boundary catches
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // Mantine reads the preferred color scheme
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
  run = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Draws the dagboard's widgets, by their labels, each time with new values, as a run gives them. */
function draw(labels: string[]) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <WidgetCrashStatus>
            {labels.map((label) => (
              <WidgetComponent
                key={label}
                widget={widget(label)}
                values={[] as NamedVariable[]}
              />
            ))}
          </WidgetCrashStatus>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const status = () =>
  container.querySelector('[data-testid="dagboard-widget-crashes"]')!;

describe("a widget that can't be drawn", () => {
  it('is said from a polite status region that is on the page before it says anything', () => {
    draw(['Prices']);
    expect(status().getAttribute('role')).toBe('status');
    expect(status().textContent).toBe('');
  });

  it('is said by its label, once its window has passed', () => {
    broken.add('Prices');
    draw(['Prices', 'Volume']);
    expect(container.textContent).toContain("Couldn't draw the widget");
    expect(status().textContent).toBe('');
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("Couldn't draw the widget Prices.");
  });

  it('is said with the others that crash with it, in one message', () => {
    broken.add('Prices').add('MACD');
    draw(['Prices', 'Volume', 'MACD']);
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("2 widgets couldn't be drawn: Prices, MACD.");
  });

  it('is not said again while it stays crashed as the dagboard draws again', () => {
    broken.add('Prices');
    draw(['Prices']);
    wait(CRASH_WINDOW_MS);
    const said = status().firstElementChild;
    draw(['Prices']);
    wait(CRASH_WINDOW_MS);
    draw(['Prices']);
    wait(CRASH_WINDOW_MS);
    // The same node: nothing new for a screen reader to say
    expect(status().firstElementChild).toBe(said);
  });

  it('is said again once it has drawn and then crashes again', () => {
    broken.add('Prices');
    draw(['Prices']);
    wait(CRASH_WINDOW_MS);
    const said = status().firstElementChild;
    broken.delete('Prices');
    draw(['Prices']);
    expect(container.textContent).toContain('Prices drawn');
    wait(CRASH_WINDOW_MS);
    broken.add('Prices');
    draw(['Prices']);
    wait(CRASH_WINDOW_MS);
    expect(status().firstElementChild).not.toBe(said);
    expect(status().textContent).toBe("Couldn't draw the widget Prices.");
  });

  it('is said after the run that drew it has ended, so after its status', () => {
    run = {};
    broken.add('Prices');
    draw(['Prices']);
    wait(CRASH_WINDOW_MS * 4);
    expect(status().textContent).toBe('');
    run = { outcome: 'done' };
    draw(['Prices']);
    expect(status().textContent).toBe('');
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("Couldn't draw the widget Prices.");
  });

  it('is said by its kind when it has no label', () => {
    expect(describeWidgetCrashes(['Line Chart'])).toBe(
      "Couldn't draw the widget Line Chart."
    );
    broken.add(' ');
    draw([' ']);
    wait(CRASH_WINDOW_MS);
    expect(status().textContent).toBe("Couldn't draw the widget Line Chart.");
  });
});
