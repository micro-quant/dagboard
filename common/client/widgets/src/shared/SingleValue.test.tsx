// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRINT_FIT_CLASS } from './report-layout.ts';
import { SingleValue } from './SingleValue.tsx';
import DateWidget from '../visualizations/date-output/widget.tsx';
import DateTimeWidget from '../visualizations/datetime-output/widget.tsx';
import FloatOutputWidget from '../visualizations/float-output/widget.tsx';
import IntegerOutputWidget from '../visualizations/int-output/widget.tsx';
import TextOutputWidget from '../visualizations/text-output/widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  await chooseLocale(ENGLISH);
});

function draw(node: ReactNode) {
  act(() => root.render(<MantineProvider>{node}</MantineProvider>));
}

/** The panel's element and the value's, as SingleValue lays them out. */
function layout() {
  const panel = container.querySelector<HTMLElement>(`.${PRINT_FIT_CLASS}`)!;
  return { panel, value: panel.querySelector<HTMLElement>(':scope > p')! };
}

/** Checks that the value fills the panel, centred, and scrolls when it overflows. */
function expectSingleValueLayout() {
  const { panel, value } = layout();
  expect(panel.style.display).toBe('flex');
  expect(panel.style.height).toBe('100%');
  expect(panel.style.overflow).toBe('auto');
  // Centred by its own margins, so that an overflow scrolls from the value's start
  expect(value.style.margin).toBe('auto');
  expect(value.style.maxWidth).toBe('100%');
  expect(value.getAttribute('dir')).toBe('auto');
}

describe('SingleValue', () => {
  it('shows its value centred in a panel that scrolls, and that a print fits to it', () => {
    draw(<SingleValue>42</SingleValue>);
    expectSingleValueLayout();
    expect(layout().value.textContent).toBe('42');
  });

  it("shows a value in its own text's direction", () => {
    draw(<SingleValue>المبيعات ارتفعت.</SingleValue>);
    expect(layout().value.getAttribute('dir')).toBe('auto');
    expect(layout().value.textContent).toBe('المبيعات ارتفعت.');
  });

  it('shows nothing for no value', () => {
    draw(<SingleValue>{null}</SingleValue>);
    expectSingleValueLayout();
    expect(layout().value.textContent).toBe('');
  });
});

const common = {
  label: '',
  disabled: false,
  required: false,
  outputs: {},
  onWidgetUpdate: () => {},
};
const MOMENT = new Date(Date.UTC(2026, 9, 5, 23, 30, 15));

describe.each([
  [
    'Text Output',
    () => <TextOutputWidget {...common} settings={{ CSS: '' }} inputs={{ '': 'ready' }} />,
    'ready',
  ],
  [
    'Int Output',
    () => (
      <IntegerOutputWidget
        {...common}
        settings={{ 'Number Format': '$0,0', CSS: '' }}
        inputs={{ '': 1234 }}
      />
    ),
    '$1,234',
  ],
  [
    'Float Output',
    () => (
      <FloatOutputWidget
        {...common}
        settings={{ 'Number Format': '0%', CSS: '' }}
        inputs={{ '': 0.5 }}
      />
    ),
    '50%',
  ],
  [
    'Date Output',
    () => (
      <DateWidget {...common} settings={{ Format: 'YYYY-MM-DD', CSS: '' }} inputs={{ '': MOMENT }} />
    ),
    '2026-10-05',
  ],
  [
    'Datetime Output',
    () => (
      <DateTimeWidget
        {...common}
        settings={{ Format: 'YYYY-MM-DD HH:mm', CSS: '' }}
        inputs={{ '': MOMENT }}
      />
    ),
    '2026-10-05 23:30',
  ],
])('the %s widget', (_name, widget, shown) => {
  it('lays its value out as SingleValue does', async () => {
    // A chosen time zone, so that the Datetime Output's text doesn't depend on the machine's
    await chooseLocale({ ...ENGLISH, timeZone: 'UTC' });
    draw(widget());
    expectSingleValueLayout();
    expect(layout().value.textContent).toBe(shown);
  });
});
