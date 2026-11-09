// @vitest-environment jsdom
// jsdom provides the page that emotion inserts the table's styles into.
import { act } from 'react';
import createCache from '@emotion/cache';
import { DEFAULT_THEME, MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ChartThemeProvider } from '../chart-theme.ts';
import { ReportLayoutProvider } from '../report-layout.ts';
import { WidgetTitleIdProvider } from '../widget-title.ts';
import Table, {
  type CoordinateRange,
  type SelectionType,
} from './CustomTableWidget.tsx';

// A crosstab of counts, whose zeros sit at the color axis's middle
const TABLE: TableType = [
  { name: 'cluster', type: 'str', isIndex: true, values: ['1', '2'] },
  { name: 'a', type: 'int', values: [0, 12] },
  { name: 'b', type: 'int', values: [6, 0] },
];

// The app's Graph Heatmap Colors, with white in the middle
const COLOR_AXIS = {
  stops: [
    [0, '#228BE6'],
    [0.5, '#FFFFFF'],
    [1, '#8B0000'],
  ],
};

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
// Mantine's color scheme reads the system's, which jsdom has no media queries for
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
// The scroll area and the table measure their boxes, which jsdom has no observer for
globalThis.ResizeObserver = vi.fn(
  class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
) as unknown as typeof ResizeObserver;

// The report's table, which prints each cell's heatmap colour as a style
function render(colorScheme: 'light' | 'dark') {
  return renderToStaticMarkup(tableIn(colorScheme));
}

const tableIn = (
  colorScheme: 'light' | 'dark',
  cache = createCache({ key: 'test' }),
  table = TABLE
) => (
  <MantineProvider
    forceColorScheme={colorScheme}
    stylesTransform={emotionTransform}
  >
    <MantineEmotionProvider cache={cache}>
      <ChartThemeProvider
        value={{
          withColorAxis: { colorAxis: COLOR_AXIS },
          withoutColorAxis: {},
        }}
      >
        <ReportLayoutProvider value>
          <Table table={table} heatmapColumns={['*']} height="100%" />
        </ReportLayoutProvider>
      </ChartThemeProvider>
    </MantineEmotionProvider>
  </MantineProvider>
);

describe('the heatmap columns', () => {
  test('color a zero white on the light card, and on the dark card a grey as dark as it, in white text', () => {
    expect(render('light')).toContain(
      '<td class="report-print-whole" style="--report-cell-background:#ffffff;color:#000">0</td>'
    );
    // Mantine's dark card is #2e2e2e
    expect(DEFAULT_THEME.colors.dark[6]).toBe('#2e2e2e');
    const dark = render('dark');
    expect(dark).toContain(
      '<td class="report-print-whole" style="--report-cell-background:#2e2e2e;color:#fff">0</td>'
    );
    expect(dark).not.toContain('--report-cell-background:#ffffff');
  });
});

describe('the header', () => {
  test('is a shade lighter than the dark card, not a black bar, as it is a shade darker than the light one', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    // The styles the table's classes insert
    const cache = createCache({ key: 'test' });
    act(() => root.render(tableIn('dark', cache)));
    act(() => root.unmount());
    const { dark, gray } = DEFAULT_THEME.colors;
    // The rules of the header's class, as emotion inserts them into the page
    const css = cache.sheet.tags
      .flatMap((tag) => [...tag.sheet!.cssRules].map((rule) => rule.cssText))
      .join('\n');
    const name = /\.(test-[\w-]+) \{position: sticky/.exec(css)![1]!;
    const header = css
      .split('\n')
      .filter((rule) => rule.includes(`.${name}`))
      .join('\n');
    expect(header).toContain(`background-color: ${dark[4]}`);
    expect(header).toContain(`background-color: ${gray[4]}`);
    expect(header).not.toContain(dark[9]);
  });
});

describe('the table on screen', () => {
  test("scrolls in the app's scroll area, not with the browser's scrollbars", () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(tableIn('light')));
    const viewport = container.querySelector(
      '.report-screen-only .mantine-ScrollArea-viewport'
    )!;
    // The scroll area's viewport holds the table, and nothing inside it scrolls on its own
    expect(viewport.querySelector('table thead')).not.toBeNull();
    for (const el of viewport.querySelectorAll<HTMLElement>('*')) {
      expect(el.style.overflow + el.style.overflowY).not.toMatch(/auto|scroll/);
    }
    act(() => root.unmount());
  });
});

describe('a table with no rows', () => {
  const EMPTY: TableType = TABLE.map((col) => ({ ...col, values: [] }));

  test('says so under its header, in a row of the grid that spans its columns', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider cache={createCache({ key: 'test' })}>
            <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 30 }}>
              <Table table={EMPTY} height={400} />
            </VirtuosoMockContext.Provider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const grid = container.querySelector('[role="grid"]')!;
    const row = grid.querySelector('tbody tr')!;
    expect(row.textContent).toBe('No records to display');
    expect(row.getAttribute('aria-rowindex')).toBe('2');
    expect(row.querySelector('td')!.getAttribute('colspan')).toBe('3');
    expect(grid.getAttribute('aria-rowcount')).toBe('2');
    act(() => root.unmount());
  });

  test('says so in a report\'s print table too', () => {
    const markup = renderToStaticMarkup(tableIn('light', undefined, EMPTY));
    expect(markup).toContain('<td colSpan="3">No records to display</td>');
  });
});

describe('a hover', () => {
  test("doesn't walk the table's rows, so it costs the same on a million rows as on ten", () => {
    // The cells read, through a proxy on each column's values
    let reads = 0;
    const counted = <T,>(values: T[]) =>
      new Proxy(values, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
          return Reflect.get(target, key, receiver);
        },
      });
    const n = 100_000;
    const big: TableType = [
      {
        name: 'x',
        type: 'int',
        values: counted(Array.from({ length: n }, (_, i) => i)),
      },
      {
        name: 'y',
        type: 'str',
        values: counted(Array.from({ length: n }, (_, i) => `r${i}`)),
      },
    ];
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(tableIn('light', undefined, big)));
    const header = container.querySelector('.report-screen-only thead th')!;
    reads = 0;
    act(() => {
      header.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    act(() => {
      header.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    // Only the rows in view are drawn again
    expect(reads).toBeLessThan(1_000);
    act(() => root.unmount());
  });
});

// A small table to select in: an index column, a number and a text column
const PICKS: TableType = [
  { name: 'team', type: 'str', isIndex: true, values: ['A', 'B', 'C', 'D'] },
  { name: 'rating', type: 'int', values: [1500, 1520, 1490, 1610] },
  { name: 'city', type: 'str', values: ['x', 'y', 'z', 'w'] },
];

/** The table drawn on screen with every row in view, in a page the keyboard can focus in */
function selectable(selectionType: SelectionType, selected?: CoordinateRange[]) {
  const onSelect = vi.fn<(range: CoordinateRange) => void>();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider cache={createCache({ key: 'test' })}>
          <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 30 }}>
            <Table
              table={PICKS}
              selectionType={selectionType}
              onSelect={onSelect}
              selectedCoordinateRanges={selected}
              height={400}
            />
          </VirtuosoMockContext.Provider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
  const cell = (row: number, col: number) =>
    grid.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!;
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
      );
    });
  /** A click on a cell, as the table reads one: a press, then a release on it */
  const click = (el: HTMLElement) => {
    act(() => {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    act(() => vi.advanceTimersByTime(250));
    act(() => {
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    });
    act(() => vi.advanceTimersByTime(250));
  };
  const done = () => {
    act(() => root.unmount());
    container.remove();
  };
  return { onSelect, grid, cell, press, click, done };
}

describe('the keyboard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('reaches the grid at one Tab stop, its first row’s first cell', () => {
    const { grid, cell, done } = selectable('row');
    const stops = grid.querySelectorAll('[tabindex="0"]');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBe(cell(0, 0));
    expect(grid.getAttribute('aria-rowcount')).toBe('5');
    expect(grid.getAttribute('aria-colcount')).toBe('3');
    done();
  });

  test.each([
    ['default', { startRow: 1, startCol: 1, endRow: 1, endCol: 1 }],
    ['cell', { startRow: 1, startCol: 1, endRow: 1, endCol: 1 }],
    ['row', { startRow: 1, startCol: 0, endRow: 1, endCol: 2 }],
    ['column', { startRow: 0, startCol: 1, endRow: 3, endCol: 1 }],
    ['range', { startRow: 1, startCol: 1, endRow: 1, endCol: 1 }],
  ] as const)(
    'selects in the %s mode what a click selects, with the arrows and Enter',
    (mode, range) => {
      const { onSelect, cell, press, click, done } = selectable(mode);
      act(() => cell(0, 0).focus());
      press('ArrowDown');
      press('ArrowRight');
      expect(document.activeElement).toBe(cell(1, 1));
      expect(cell(1, 1).tabIndex).toBe(0);
      expect(cell(0, 0).tabIndex).toBe(-1);
      press('Enter');
      expect(onSelect).toHaveBeenLastCalledWith(range);
      onSelect.mockClear();
      click(cell(1, 1));
      expect(onSelect).toHaveBeenLastCalledWith(range);
      done();
    }
  );

  test('selects with Space too', () => {
    const { onSelect, cell, press, done } = selectable('row');
    act(() => cell(0, 0).focus());
    press('ArrowDown');
    press(' ');
    expect(onSelect).toHaveBeenLastCalledWith({ startRow: 1, startCol: 0, endRow: 1, endCol: 2 });
    done();
  });

  test('says which cells, and which header, are selected', () => {
    const column = { startRow: 0, startCol: 2, endRow: 3, endCol: 2 };
    const { grid, cell, done } = selectable('column', [column]);
    expect(grid.getAttribute('aria-multiselectable')).toBe('true');
    expect(cell(1, 2).getAttribute('aria-selected')).toBe('true');
    expect(cell(1, 1).getAttribute('aria-selected')).toBe('false');
    expect(cell(-1, 2).getAttribute('aria-selected')).toBe('true');
    expect(cell(-1, 1).getAttribute('aria-selected')).toBe('false');
    done();
  });

  test('extends a range with Shift and the arrows in the range mode', () => {
    const { onSelect, cell, press, done } = selectable('range');
    act(() => cell(0, 0).focus());
    press('ArrowRight');
    press('Enter');
    press('ArrowDown', { shiftKey: true });
    press('ArrowRight', { shiftKey: true });
    expect(onSelect).toHaveBeenLastCalledWith({ startRow: 0, startCol: 1, endRow: 1, endCol: 2 });
    expect(document.activeElement).toBe(cell(1, 2));
    done();
  });

  test('selects a column from its header with Enter, in the column mode', () => {
    const { onSelect, cell, press, done } = selectable('column');
    act(() => cell(0, 0).focus());
    press('ArrowRight');
    press('ArrowUp');
    expect(document.activeElement).toBe(cell(-1, 1));
    expect(document.activeElement!.tagName).toBe('TH');
    press('Enter');
    expect(onSelect).toHaveBeenLastCalledWith({ startRow: 0, startCol: 1, endRow: 3, endCol: 1 });
    done();
  });

  test('stops at the edges, and goes to the ends with Home, End and Control', () => {
    const { cell, press, done } = selectable('cell');
    act(() => cell(0, 0).focus());
    press('ArrowLeft');
    expect(document.activeElement).toBe(cell(0, 0));
    press('End');
    expect(document.activeElement).toBe(cell(0, 2));
    press('End', { ctrlKey: true });
    expect(document.activeElement).toBe(cell(3, 2));
    press('ArrowDown');
    expect(document.activeElement).toBe(cell(3, 2));
    press('Home', { ctrlKey: true });
    expect(document.activeElement).toBe(cell(-1, 0));
    done();
  });

  test("leaves Alt or ⌘ with an arrow, the browser's Back and Forward, to the browser", () => {
    const { cell, done } = selectable('cell');
    act(() => cell(0, 0).focus());
    for (const init of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
        ...init,
      });
      act(() => {
        cell(0, 0).dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(cell(0, 0));
    }
    done();
  });
});

describe('a column of files', () => {
  test('shows each file as its type and size, not as an object', () => {
    const files: TableType = [
      { name: 'name', type: 'str', values: ['Acme', 'Bolt'] },
      {
        name: 'logo',
        type: 'bytes',
        values: [{ typeRef: 'image/png', value: 'iVBORw==' }, null],
      },
    ];
    // drawn as a report, which draws every row
    const html = renderToStaticMarkup(tableIn('light', undefined, files));
    expect(html).toContain('PNG Image, 4 bytes');
    expect(html).not.toContain('[object Object]');
  });
});


describe("the grid's name", () => {
  // The grid drawn below a widget title whose id is `titleId`, or with none
  function gridUnder(titleId: string | undefined) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider cache={createCache({ key: 'test' })}>
            <WidgetTitleIdProvider value={titleId}>
              <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 30 }}>
                <Table table={TABLE} height={400} />
              </VirtuosoMockContext.Provider>
            </WidgetTitleIdProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const labelledBy = container
      .querySelector('[role="grid"]')!
      .getAttribute('aria-labelledby');
    act(() => root.unmount());
    container.remove();
    return labelledBy;
  }

  test("is its widget's title, and none when the widget has no title", () => {
    expect(gridUnder('title-7')).toBe('title-7');
    expect(gridUnder(undefined)).toBeNull();
  });
});
