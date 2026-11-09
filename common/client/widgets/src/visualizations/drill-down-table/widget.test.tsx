// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the table read.
import { act } from 'react';
import { DEFAULT_THEME, MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
  PSEUDO_LOCALE,
  t,
} from '@microquant/model/core/i18n/locale';
import { pseudoLocalize } from '@microquant/model/core/i18n/pseudo';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { ChartThemeProvider } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import { tableSurface } from '../../shared/table-surface.ts';
import {
  ViewStateKeyProvider,
  ViewStatesProvider,
  type ViewStates,
} from '../../shared/view-state.ts';
import { WidgetTitleIdProvider } from '../../shared/widget-title.ts';
import type { TableVizWidgetProps } from './config.ts';
import { expandedState } from './groups.ts';
import DrillDownTable from './widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const TABLE: TableType = [
  {
    name: 'Region',
    type: 'str',
    values: ['Europe', 'Asia', 'Europe', 'Europe'],
  },
  {
    name: 'Country',
    type: 'str',
    values: ['France', 'Japan', 'Germany', 'France'],
  },
  { name: 'Sales', type: 'float', values: [10, 20, 30, 40] },
];

// The appearance's colours, which the table's diverging scale takes
const THEME = {
  withColorAxis: { colorAxis: { minColor: 'blue', maxColor: 'red' } },
  withoutColorAxis: {},
};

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
  // The table draws the rows that fit its box, which jsdom's would leave none of
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width: 800, height: 600 })
  );
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function settings(
  groupBy: string[],
  expandedGroups: string[]
): TableVizWidgetProps['settings'] {
  return {
    'Group By': groupBy,
    'Expanded Groups': expandedGroups,
    'Column Aggregations': [['Sales', 'sum']],
    'Diverging Color Scale': [],
    'Column Formats': [['Sales', '0.0']],
    'Selection Mode': 'single-row',
    'Hide Columns': [],
  };
}

// Draws the table on screen, or in a report, as the dagboard's widget 7, with the dagboard's view states
function draw(
  widgetSettings: TableVizWidgetProps['settings'],
  {
    inReport,
    states,
    onWidgetUpdate = () => {},
    table = TABLE,
    titleId,
  }: {
    inReport: boolean;
    states: ViewStates;
    onWidgetUpdate?: TableVizWidgetProps['onWidgetUpdate'];
    table?: TableType;
    titleId?: string;
  }
) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <ChartThemeProvider value={THEME}>
            <ViewStatesProvider value={states}>
              <ViewStateKeyProvider value="7">
                <WidgetTitleIdProvider value={titleId}>
                <ReportLayoutProvider value={inReport}>
                  <DrillDownTable
                    label=""
                    disabled={false}
                    required={false}
                    settings={widgetSettings}
                    inputs={{ '': table }}
                    outputs={{
                      'Selected Values': [],
                      'Selected Coordinates': [],
                    }}
                    onWidgetUpdate={onWidgetUpdate}
                  />
                </ReportLayoutProvider>
                </WidgetTitleIdProvider>
              </ViewStateKeyProvider>
            </ViewStatesProvider>
          </ChartThemeProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

// The text of each row of the printed table's cells, the header's first
function printed(): string[][] {
  const table = container.querySelector('table.report-print-table');
  expect(table).not.toBeNull();
  return [...table!.querySelectorAll('tr')].map((tr) =>
    [...tr.querySelectorAll('th, td')].map((cell) => cell.textContent ?? '')
  );
}

describe('expandedState', () => {
  it('expands no group by default, every group for "all", and each listed group with the groups it is in', () => {
    expect(expandedState([])).toEqual({});
    expect(expandedState(['Region:Europe', 'all'])).toBe(true);
    expect(
      expandedState(['Region:Europe>Country:France', 'Region:Asia'])
    ).toEqual({
      'Region:Europe': true,
      'Region:Europe>Country:France': true,
      'Region:Asia': true,
    });
  });
});

describe('the drill-down table in a report', () => {
  it('prints each group collapsed, with its count and aggregates, when no group is expanded by default', () => {
    draw(settings(['Region'], []), { inReport: true, states: new Map() });
    expect(printed()).toEqual([
      ['Region', 'Country', 'Sales'],
      ['Europe (3)', '', '80.0'],
      ['Asia (1)', '', '20.0'],
    ]);
  });

  it('prints every row of every group for "all", in the columns\' formats', () => {
    draw(settings(['Region'], ['all']), { inReport: true, states: new Map() });
    expect(printed()).toEqual([
      ['Region', 'Country', 'Sales'],
      ['Europe (3)', '', '80.0'],
      ['', 'France', '10.0'],
      ['', 'Germany', '30.0'],
      ['', 'France', '40.0'],
      ['Asia (1)', '', '20.0'],
      ['', 'Japan', '20.0'],
    ]);
  });

  it('prints the rows of the groups the setting lists, a nested one within its parent', () => {
    draw(settings(['Region', 'Country'], ['Region:Europe>Country:France']), {
      inReport: true,
      states: new Map(),
    });
    expect(printed()).toEqual([
      ['Region, Country', 'Sales'],
      ['Europe (2)', '80.0'],
      ['France (2)', '50.0'],
      ['', '10.0'],
      ['', '40.0'],
      ['Germany (1)', '30.0'],
      ['Asia (1)', '20.0'],
    ]);
  });

  it('prints the groups the viewer expanded on screen, which the report draws anew', () => {
    const states: ViewStates = new Map();
    draw(settings(['Region'], []), { inReport: false, states });
    const expand = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Expand"]'
    );
    expect(expand).not.toBeNull();
    act(() => expand!.click());
    act(() => root.unmount());
    root = createRoot(container);

    draw(settings(['Region'], []), { inReport: true, states });
    expect(printed()).toEqual([
      ['Region', 'Country', 'Sales'],
      ['Europe (3)', '', '80.0'],
      ['', 'France', '10.0'],
      ['', 'Germany', '30.0'],
      ['', 'France', '40.0'],
      ['Asia (1)', '', '20.0'],
    ]);
  });

  it('opens as a changed setting says, over what the viewer expanded', () => {
    const states: ViewStates = new Map();
    draw(settings(['Region'], []), { inReport: false, states });
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!
        .click()
    );
    draw(settings(['Region'], ['Region:Asia']), { inReport: true, states });
    expect(printed()).toEqual([
      ['Region', 'Country', 'Sales'],
      ['Europe (3)', '', '80.0'],
      ['Asia (1)', '', '20.0'],
      ['', 'Japan', '20.0'],
    ]);
  });
});

describe('the drill-down table\'s grouping bar', () => {
  it('names the columns of the Group By setting, with no button that does nothing', () => {
    draw(settings(['Region', 'Country'], []), {
      inReport: false,
      states: new Map(),
    });
    const bar = [...container.querySelectorAll('.mantine-Alert-root')].find(
      (alert) => alert.textContent?.startsWith('Grouped by')
    );
    expect(bar).toBeDefined();
    expect(bar!.querySelectorAll('button')).toHaveLength(0);
    expect(
      [...bar!.querySelectorAll('.mantine-Badge-root')].map(
        (badge) => badge.textContent
      )
    ).toEqual(['Region', 'Country']);
    expect(bar!.textContent).toBe('Grouped by Region, then by Country');
  });

  it('is text in its place, not an alert that a screen reader breaks in with', () => {
    draw(settings(['Region', 'Country'], []), {
      inReport: false,
      states: new Map(),
    });
    const bar = [...container.querySelectorAll('.mantine-Alert-root')].find(
      (alert) => alert.textContent?.startsWith('Grouped by')
    )!;
    expect(bar.getAttribute('role')).toBe('none');
    expect(bar.closest('[role="alert"], [role="status"], [aria-live]')).toBeNull();
  });
});

describe('the drill-down table on screen', () => {
  it("shows a group's total in its column's format", () => {
    draw(settings(['Region'], []), { inReport: false, states: new Map() });
    const europe = [...container.querySelectorAll('tr')].find((tr) =>
      /^Europe\s*\(3\)/.test(tr.textContent ?? '')
    );
    expect(europe?.textContent).toContain('80.0');
    expect(europe?.textContent).not.toContain('80.00');
  });

  it('selects a nested group by its own values, and the levels below it empty', async () => {
    const onWidgetUpdate = vi.fn();
    draw(settings(['Region', 'Country'], []), {
      inReport: false,
      states: new Map(),
      onWidgetUpdate,
    });
    const rows = () => [...container.querySelectorAll('tr')];
    const europe = rows().find((tr) => /^Europe/.test(tr.textContent ?? ''));
    await act(async () =>
      europe!
        .querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!
        .click()
    );
    // Germany is Europe's second group, and the table's second row is Asia's
    const germany = rows().find((tr) =>
      /^Germany\s*\(1\)/.test(tr.textContent ?? '')
    );
    expect(germany).toBeDefined();
    act(() => germany!.click());
    const selected = onWidgetUpdate.mock.lastCall![0][
      'Selected Values'
    ] as TableType;
    expect(
      Object.fromEntries(selected.map((col) => [col.name, col.values[0]]))
    ).toEqual({ Region: 'Europe', Country: 'Germany', Sales: NaN });
  });

  it('selects a group that holds groups of its own by its own value', () => {
    const onWidgetUpdate = vi.fn();
    draw(settings(['Region', 'Country'], []), {
      inReport: false,
      states: new Map(),
      onWidgetUpdate,
    });
    // Asia is the second region, whose first group, Japan, is the first of its own siblings
    const asia = [...container.querySelectorAll('tr')].find((tr) =>
      /^Asia/.test(tr.textContent ?? '')
    );
    act(() => asia!.click());
    const selected = onWidgetUpdate.mock.lastCall![0][
      'Selected Values'
    ] as TableType;
    expect(
      Object.fromEntries(selected.map((col) => [col.name, col.values[0]]))
    ).toEqual({ Region: 'Asia', Country: '', Sales: NaN });
  });
});

// mantine-react-table's own English, which the table showed in every language
const TABLE_ENGLISH = [
  'Grouped by',
  'then by',
  'Show/Hide filters',
  'Expand all',
  'Collapse all',
  'Expand',
  'Filter by',
  'Clear filter',
  'No records to display',
];

describe('the drill-down table after an edit of its settings', () => {
  // The rows' text and the headers' names, as the table shows them
  const rows = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) => tr.textContent);
  const headers = () =>
    [...container.querySelectorAll('thead th')]
      .map((th) => th.textContent?.trim())
      .filter((text) => text);

  it('shows new formats and hidden columns with the same input', () => {
    const states: ViewStates = new Map();
    draw(settings([], []), { inReport: false, states });
    expect(rows()[0]).toContain('France10.0');
    expect(headers()).toEqual(['Region', 'Country', 'Sales']);

    draw(
      {
        ...settings([], []),
        'Column Formats': [['Sales', '0.000']],
        'Hide Columns': ['Country'],
      },
      { inReport: false, states }
    );
    expect(rows()[0]).toBe('Europe10.000');
    expect(headers()).toEqual(['Region', 'Sales']);
  });

  it('colours the column that a new Diverging Color Scale names', () => {
    const states: ViewStates = new Map();
    const salesColour = () =>
      getComputedStyle(
        container.querySelector('tbody tr td:last-child > div')!
      ).color;
    draw(settings([], []), { inReport: false, states });
    expect(salesColour()).not.toBe('rgb(0, 0, 255)');

    draw(
      { ...settings([], []), 'Diverging Color Scale': ['Sales'] },
      { inReport: false, states }
    );
    expect(salesColour()).toBe('rgb(0, 0, 255)');
  });

  it("shows a new aggregate, and keeps open the groups the viewer opened", async () => {
    const states: ViewStates = new Map();
    draw(settings(['Region'], []), { inReport: false, states });
    const europe = () =>
      [...container.querySelectorAll('tr')].find((tr) =>
        /^Europe\s*\(3\)/.test(tr.textContent ?? '')
      );
    expect(europe()?.textContent).toContain('80.0');
    await act(async () =>
      europe()!
        .querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!
        .click()
    );
    expect(rows().some((row) => row?.includes('Germany'))).toBe(true);

    draw(
      { ...settings(['Region'], []), 'Column Aggregations': [['Sales', 'max']] },
      { inReport: false, states }
    );
    expect(europe()?.textContent).toContain('40.0');
    expect(europe()?.textContent).not.toContain('80.0');
    expect(rows().some((row) => row?.includes('Germany'))).toBe(true);
  });
});

describe("the drill-down table's extent", () => {
  const extent = (format: string): TableVizWidgetProps['settings'] => ({
    ...settings(['Region'], []),
    'Column Aggregations': [['Sales', 'extent']],
    'Column Formats': format ? [['Sales', format]] : [],
  });
  const europe = () =>
    [...container.querySelectorAll('tr')].find((tr) =>
      /^Europe\s*\(3\)/.test(tr.textContent ?? '')
    )?.textContent;

  it("shows a group's smallest and biggest values in the column's format", () => {
    draw(extent('0.0'), { inReport: false, states: new Map() });
    expect(europe()).toContain('10.0 – 40.0');
    expect(europe()).not.toContain(']');
  });

  it('shows them to two decimals in a column with no format', () => {
    draw(extent(''), { inReport: false, states: new Map() });
    expect(europe()).toContain('10.00 – 40.00');
  });

  it('prints them so in a report', () => {
    draw(extent('0.0'), { inReport: true, states: new Map() });
    expect(printed().slice(1)).toEqual([
      ['Europe (3)', '', '10.0 – 40.0'],
      ['Asia (1)', '', '20.0 – 20.0'],
    ]);
  });
});

// The table's text, with its controls' names, tooltips and placeholders
function shownText(): string {
  const names = [
    ...container.querySelectorAll('[aria-label], [title], [placeholder]'),
  ].flatMap((element) =>
    ['aria-label', 'title', 'placeholder'].map(
      (name) => element.getAttribute(name) ?? ''
    )
  );
  return [container.textContent ?? '', ...names].join('\n');
}

describe('the drill-down table with columns of the same name', () => {
  it("shows each column's own values, and groups by the first of them", () => {
    // pd.concat of two frames that each have a close column gives two columns named close
    const closes = [
      TABLE[0]!,
      { name: 'close', type: 'float', values: [1, 2, 3, 4] },
      { name: 'close', type: 'float', values: [10, 20, 30, 40] },
    ] as TableType;
    const rows = () =>
      [...container.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.querySelectorAll('td')].map((td) => td.textContent)
      );
    draw(
      { ...settings([], []), 'Column Aggregations': [], 'Column Formats': [] },
      { inReport: false, states: new Map(), table: closes }
    );
    expect(rows()).toEqual([
      ['Europe', '1', '10'],
      ['Asia', '2', '20'],
      ['Europe', '3', '30'],
      ['Europe', '4', '40'],
    ]);
    draw(
      { ...settings(['close'], []), 'Column Aggregations': [], 'Column Formats': [] },
      { inReport: false, states: new Map(), table: closes }
    );
    expect(rows().map((row) => row.join(''))).toEqual([
      '1(1)',
      '2(1)',
      '3(1)',
      '4(1)',
    ]);
  });
});

describe("the drill-down table's min, max and extent with NaN", () => {
  // A float column holds NaN and the infinities as the text protobuf JSON writes them
  const sales = (values: unknown[]) =>
    [
      TABLE[0]!,
      { name: 'Sales', type: 'float', values },
    ] as unknown as TableType;
  const europe = (agg: string, values: unknown[]) => {
    draw(
      {
        ...settings(['Region'], []),
        'Column Aggregations': [['Sales', agg]],
        'Column Formats': [],
      },
      { inReport: false, states: new Map(), table: sales(values) }
    );
    return [...container.querySelectorAll('tbody tr')]
      .map((tr) => tr.textContent ?? '')
      .find((text) => text.startsWith('Europe'));
  };

  it.each([
    ['min', 'Europe(3)30.00'],
    ['max', 'Europe(3)40.00'],
    ['extent', 'Europe(3)30.00 – 40.00'],
  ])("skips a group's first NaN in %s", (agg, shown) => {
    expect(europe(agg, ['NaN', 20, 30, 40])).toBe(shown);
  });

  it('skips a NaN in the middle of a group, and takes the infinities as numbers', () => {
    expect(europe('extent', [10, 20, 'NaN', 40])).toBe('Europe(3)10.00 – 40.00');
    expect(europe('extent', ['-Infinity', 20, 'NaN', 40])).toBe(
      'Europe(3)-Infinity – 40.00'
    );
  });

  it('shows a blank cell for a group of nothing but NaN and missing cells', () => {
    expect(europe('max', ['NaN', 20, null, 'NaN'])).toBe('Europe(3)');
  });
});

describe("the drill-down table's median with NaN and missing cells", () => {
  // A float column holds NaN as the text protobuf JSON writes
  const europe = (values: unknown[]) => {
    draw(
      {
        ...settings(['Region'], []),
        'Column Aggregations': [['Sales', 'median']],
        'Column Formats': [],
      },
      {
        inReport: false,
        states: new Map(),
        table: [
          TABLE[0]!,
          { name: 'Sales', type: 'float', values },
        ] as unknown as TableType,
      }
    );
    return [...container.querySelectorAll('tbody tr')]
      .map((tr) => tr.textContent ?? '')
      .find((text) => text.startsWith('Europe'));
  };

  it("skips a group's NaN and missing cells, as pandas does", () => {
    // Europe's rows are the first, third and fourth
    expect(europe([10, 99, 'NaN', 40])).toBe('Europe(3)25.00');
    expect(europe([10, 99, null, 40])).toBe('Europe(3)25.00');
    expect(europe([50, 99, NaN, 10])).toBe('Europe(3)30.00');
  });

  it('takes the middle of an odd count, and shows a blank cell for nothing but NaN', () => {
    expect(europe([10, 99, 30, 20])).toBe('Europe(3)20.00');
    expect(europe(['NaN', 99, null, 'NaN'])).toBe('Europe(3)');
  });
});

describe('the drill-down table with an aggregate on a Group By column', () => {
  const YEARS: TableType = [
    TABLE[0]!,
    { name: 'Year', type: 'int', values: [2020, 2021, 2020, 2021] },
    { name: 'Units', type: 'int', values: [1, 2, 3, 4] },
    { name: 'Price', type: 'float', values: [1.5, 2.5, 3.5, 4.5] },
  ];
  // Groups by `groupBy`, with `agg` on Year, and the other columns' own aggregates
  const withAggregate = (
    groupBy: string[],
    agg: string
  ): TableVizWidgetProps['settings'] => ({
    ...settings(groupBy, []),
    'Column Aggregations': [
      ['Year', agg],
      ['Units', 'sum'],
      ['Price', 'extent'],
    ],
    'Column Formats': [['Price', '0.0']],
  });
  const shownRows = () =>
    [...container.querySelectorAll('tbody tr')].map(
      (tr) => tr.textContent ?? ''
    );
  const AGGREGATES = ['extent', 'min', 'max', 'mean'];

  it.each(AGGREGATES)(
    "shows each group's value and the other columns' aggregates for %s on its column",
    (agg) => {
      draw(withAggregate(['Year'], agg), {
        inReport: false,
        states: new Map(),
        table: YEARS,
      });
      expect(shownRows()).toEqual([
        '2020(2)4.001.5 – 3.5',
        '2021(2)6.002.5 – 4.5',
      ]);
    }
  );

  it.each(AGGREGATES)(
    "prints each group's value and the other columns' aggregates for %s on its column",
    (agg) => {
      draw(withAggregate(['Year'], agg), {
        inReport: true,
        states: new Map(),
        table: YEARS,
      });
      expect(printed()).toEqual([
        ['Year', 'Region', 'Units', 'Price'],
        ['2020 (2)', '', '4.00', '1.5 – 3.5'],
        ['2021 (2)', '', '6.00', '2.5 – 4.5'],
      ]);
    }
  );

  it.each(AGGREGATES)(
    'prints the groups of a nested Group By column with %s on it',
    (agg) => {
      draw(
        {
          ...withAggregate(['Region', 'Year'], agg),
          'Expanded Groups': ['Region:Europe'],
        },
        { inReport: true, states: new Map(), table: YEARS }
      );
      expect(printed()).toEqual([
        ['Region, Year', 'Units', 'Price'],
        ['Europe (2)', '8.00', '1.5 – 4.5'],
        ['2020 (2)', '4.00', '1.5 – 3.5'],
        ['2021 (1)', '4.00', '4.5 – 4.5'],
        ['Asia (1)', '2.00', '2.5 – 2.5'],
      ]);
    }
  );
});

describe("the drill-down table's aggregates in a column with no format", () => {
  const europe = (column: TableType[number], aggregate: string) => {
    draw(
      {
        ...settings(['Region'], []),
        'Column Aggregations': [[column.name, aggregate]],
        'Column Formats': [],
      },
      {
        inReport: false,
        states: new Map(),
        table: [TABLE[0]!, column] as TableType,
      }
    );
    return [...container.querySelectorAll('tbody tr')]
      .map((tr) => tr.textContent ?? '')
      .find((text) => text.startsWith('Europe'));
  };
  const days = {
    name: 'Day',
    type: 'date',
    values: ['2026-01-05', '2026-01-01', '2026-01-09', '2026-01-07'].map(
      (day) => new Date(`${day}T00:00:00Z`)
    ),
  } as unknown as TableType[number];

  it('shows the least and greatest of a date column as its cells show dates', () => {
    expect(europe(days, 'min')).toBe('Europe(3)Jan 05 2026, 00:00:00');
    expect(europe(days, 'extent')).toBe(
      'Europe(3)Jan 05 2026, 00:00:00 – Jan 09 2026, 00:00:00'
    );
  });

  it('shows the greatest of a text column as text', () => {
    const names = {
      name: 'Name',
      type: 'str',
      values: ['Lyon', 'Osaka', 'Bonn', 'Paris'],
    } as TableType[number];
    expect(europe(names, 'max')).toBe('Europe(3)Paris');
  });

  it("shows a small number's digits rather than 0.00, and a large one in groups", () => {
    const returns = {
      name: 'Return',
      type: 'float',
      values: [0.0012, 0.5, 0.0008, 0.0016],
    } as TableType[number];
    expect(europe(returns, 'mean')).toBe('Europe(3)0.0012');
    const sales = {
      name: 'Sales',
      type: 'float',
      values: [1_000_000, 20, 234_567.891, 0],
    } as TableType[number];
    expect(europe(sales, 'sum')).toBe('Europe(3)1,234,567.89');
  });
});

describe('the drill-down table in another language', () => {
  beforeAll(() => {
    addLanguage(PSEUDO_LOCALE, async () => ({ pseudo: pseudoLocalize }));
  });

  beforeEach(async () => {
    await chooseLocale({
      language: PSEUDO_LOCALE,
      formats: null,
      timeZone: null,
    });
  });

  afterEach(async () => {
    await chooseLocale(ENGLISH);
  });

  it('shows the grouping bar, the buttons and the filter fields in it, with no English of the table', () => {
    draw(settings(['Region'], []), { inReport: false, states: new Map() });
    const toggle = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${t('Show/Hide filters')}"]`
    );
    expect(toggle).not.toBeNull();
    act(() => toggle!.click());

    const text = shownText();
    expect(text).toContain(t('Grouped by'));
    expect(text).toContain(t('Expand all'));
    expect(
      container.querySelector(
        // mantine-react-table puts the column's name in place of {column}
        `input[placeholder="${t('Filter by {column}', { column: '{column}' }).replace('{column}', 'Sales')}"]`
      )
    ).not.toBeNull();
    for (const english of TABLE_ENGLISH) {
      expect(text).not.toContain(english);
    }
  });
});

describe("the drill-down table's surface", () => {
  it('draws its rows, striped rows and header in the colours the table widgets share', () => {
    draw(settings([], []), { inReport: false, states: new Map() });
    const surface = tableSurface(DEFAULT_THEME, 'light');
    const paper = container.querySelector<HTMLElement>('.mantine-Paper-root')!;
    expect(
      paper.style.getPropertyValue('--mrt-base-background-color')
    ).toBe(surface.row);
    expect(
      paper.style.getPropertyValue('--mrt-striped-row-background-color')
    ).toBe(surface.stripedRow);
    // Every second row is striped, as the Table's are
    const striped = [...container.querySelectorAll('tbody tr')].map((tr) =>
      tr.getAttribute('data-striped')
    );
    expect(striped.slice(0, 4)).toEqual(['false', 'even', 'false', 'even']);
    const header = container.querySelector<HTMLElement>('thead th')!;
    expect(header.style.backgroundColor).not.toBe('');
  });
});

describe('the drill-down table with a date column, west of UTC', () => {
  // Jan 5 to 7 at UTC midnight, which is the evening before in New York
  const DATES: TableType = [
    {
      name: 'Day',
      type: 'date',
      values: [5, 6, 6, 7].map((day) => new Date(Date.UTC(2026, 0, day))),
    },
    { name: 'Sales', type: 'float', values: [10, 20, 30, 40] },
  ];
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    process.env.TZ = zone;
  });

  function drawDates(
    groupBy: string[],
    expandedGroups: string[],
    onWidgetUpdate: TableVizWidgetProps['onWidgetUpdate'] = () => {},
    inReport = false,
    selected: TableType = []
  ) {
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <ChartThemeProvider value={THEME}>
              <ViewStatesProvider value={new Map()}>
                <ViewStateKeyProvider value="7">
                  <ReportLayoutProvider value={inReport}>
                  <DrillDownTable
                    label=""
                    disabled={false}
                    required={false}
                    settings={{
                      ...settings(groupBy, expandedGroups),
                      'Column Formats': [],
                    }}
                    inputs={{ '': DATES }}
                    outputs={{
                      'Selected Values': selected,
                      'Selected Coordinates': [],
                    }}
                    onWidgetUpdate={onWidgetUpdate}
                  />
                  </ReportLayoutProvider>
                </ViewStateKeyProvider>
              </ViewStatesProvider>
            </ChartThemeProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
  }
  const rowTexts = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) =>
      (tr.textContent ?? '').trim()
    );

  it('shows each date as its day, as the Table does', () => {
    drawDates([], []);
    const text = rowTexts().join('\n');
    expect(text).toContain('Jan 05 2026, 00:00:00');
    expect(text).toContain('Jan 07 2026, 00:00:00');
    expect(text).not.toContain('GMT');
    expect(text).not.toContain('Jan 04');
  });

  it('shows the groups of a date column as their days', () => {
    drawDates(['Day'], []);
    const rows = rowTexts();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^Jan 05 2026, 00:00:00\s*\(1\)/);
    expect(rows[1]).toMatch(/^Jan 06 2026, 00:00:00\s*\(2\)/);
    expect(rows[2]).toMatch(/^Jan 07 2026, 00:00:00\s*\(1\)/);
  });

  it('expands the group that Expanded Groups names by its day', () => {
    drawDates(['Day'], ['Day:2026-01-06'], () => {}, true);
    expect(printed()).toEqual([
      ['Day', 'Sales'],
      ['Jan 05 2026, 00:00:00 (1)', '10.00'],
      ['Jan 06 2026, 00:00:00 (2)', '50.00'],
      ['', '20'],
      ['', '30'],
      ['Jan 07 2026, 00:00:00 (1)', '40.00'],
    ]);
  });

  it("selects a date's group by its day, and marks its row selected", () => {
    const onWidgetUpdate = vi.fn();
    drawDates(['Day'], [], onWidgetUpdate);
    const jan6 = [
      ...container.querySelectorAll<HTMLTableRowElement>('tbody tr'),
    ].find((tr) =>
      /^Jan 06/.test((tr.textContent ?? '').trim())
    );
    act(() => jan6!.click());
    const selected = onWidgetUpdate.mock.lastCall![0][
      'Selected Values'
    ] as TableType;
    expect(selected[0]!.values).toEqual([new Date(Date.UTC(2026, 0, 6))]);

    drawDates(['Day'], [], onWidgetUpdate, false, selected);
    // Only the selected row has a class of the widget's own, which colours it
    const marked = [...container.querySelectorAll('tbody tr')].filter((tr) =>
      /\bcss-/.test(tr.className)
    );
    expect(marked.map((tr) => (tr.textContent ?? '').trim())).toEqual([
      expect.stringMatching(/^Jan 06/),
    ]);
  });
});

describe("the drill-down table's column filters", () => {
  const FILTERED: TableType = [
    {
      name: 'When',
      type: 'datetime',
      values: [
        new Date(Date.UTC(2024, 0, 15)),
        new Date(Date.UTC(2024, 1, 20)),
      ],
    },
    { name: 'Sales', type: 'float', values: [1234.5, -20] },
    { name: 'Name', type: 'str', values: ['Alpha', 'Beta'] },
  ];

  const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 600)));

  // Draws the table with its filter fields open
  async function drawFiltered() {
    draw(
      {
        ...settings([], []),
        'Column Aggregations': [],
        'Column Formats': [['Sales', '0,0.00']],
        'Diverging Color Scale': ['Sales'],
      },
      { inReport: false, states: new Map(), table: FILTERED }
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Show/Hide filters"]'
        )!
        .click()
    );
    await settle();
  }

  // Types `text` in the column's filter field, and waits for the table to take it
  async function filter(column: string, text: string) {
    const field = container.querySelector<HTMLInputElement>(
      `thead input[placeholder="Filter by ${column}"]`
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
  }

  const rows = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')
    );

  it('keeps showing the formatted values of the cells that match', async () => {
    await drawFiltered();
    await filter('Name', 'alp');
    expect(rows()).toEqual([['Jan 15 2024, 00:00:00', '1,234.50', 'Alpha']]);
    await filter('Name', '');
    await filter('Sales', '20');
    expect(rows()).toEqual([['Feb 20 2024, 00:00:00', '-20.00', 'Beta']]);
  });

  it('keeps the diverging colour of a number that matches', async () => {
    await drawFiltered();
    const colour = () =>
      getComputedStyle(
        container.querySelectorAll('tbody tr')[0]!.querySelectorAll('td')[1]!
          .firstElementChild!
      ).color;
    await filter('Sales', '20');
    expect(colour()).toBe('rgb(255, 0, 0)');
  });

  it('finds a cell by its text as it shows it, a formatted number or a date', async () => {
    await drawFiltered();
    await filter('Sales', '1,234.5');
    expect(rows().map((row) => row[2])).toEqual(['Alpha']);
    await filter('Sales', '');
    await filter('When', 'Feb 20 2024, 00');
    expect(rows().map((row) => row[2])).toEqual(['Beta']);
    await filter('When', '');
    await filter('Name', ' beta ');
    expect(rows().map((row) => row[2])).toEqual(['Beta']);
  });
});

describe('the drill-down table with a dot in a column\'s name', () => {
  const DOTTED: TableType = [
    { name: 'Avg. region', type: 'str', values: ['Europe', 'Asia', 'Europe'] },
    { name: 'ret.1d', type: 'float', values: [1.5, 2.5, 3.5] },
  ];

  const rows = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')
    );

  it('shows the column\'s values on screen', () => {
    draw(
      {
        ...settings([], []),
        'Column Aggregations': [],
        'Column Formats': [['ret.1d', '0.00']],
      },
      { inReport: false, states: new Map(), table: DOTTED }
    );
    expect(rows()).toEqual([
      ['Europe', '1.50'],
      ['Asia', '2.50'],
      ['Europe', '3.50'],
    ]);
  });

  it('groups by it and sums the other in its format', () => {
    draw(
      {
        ...settings(['Avg. region'], []),
        'Column Aggregations': [['ret.1d', 'sum']],
        'Column Formats': [['ret.1d', '0.00']],
      },
      { inReport: false, states: new Map(), table: DOTTED }
    );
    const texts = [...container.querySelectorAll('tr')].map((tr) =>
      (tr.textContent ?? '').trim()
    );
    expect(texts).toEqual([
      'Avg. regionret.1d',
      'Europe(2)5.00',
      'Asia(1)2.50',
    ]);
  });
});

describe('the drill-down table with a Group By column it does not draw', () => {
  const rowTexts = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) =>
      (tr.textContent ?? '').trim()
    );

  it('draws an empty table, which has no columns to group by', () => {
    const empty = TABLE.map((col) => ({ ...col, values: [] })) as TableType;
    draw(settings(['Region'], []), {
      inReport: false,
      states: new Map(),
      table: empty,
    });
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.textContent).not.toContain("Couldn't draw");
  });

  it('draws the rows ungrouped when Group By names a column the table lacks', () => {
    draw(settings(['Nope'], []), { inReport: false, states: new Map() });
    expect(rowTexts()).toEqual([
      'EuropeFrance10.0',
      'AsiaJapan20.0',
      'EuropeGermany30.0',
      'EuropeFrance40.0',
    ]);
  });

  it('draws the rows ungrouped when Hide Columns hides the Group By column', () => {
    draw(
      { ...settings(['Region'], []), 'Hide Columns': ['Region'] },
      { inReport: false, states: new Map() }
    );
    expect(rowTexts()).toEqual([
      'France10.0',
      'Japan20.0',
      'Germany30.0',
      'France40.0',
    ]);
  });

  it('groups by the columns it draws, and skips the others', () => {
    draw(settings(['Nope', 'Region'], []), {
      inReport: false,
      states: new Map(),
    });
    expect(rowTexts()).toEqual(['Europe(3)80.0', 'Asia(1)20.0']);
  });
});

describe("the drill-down table's size, for assistive technology", () => {
  const table = () => container.querySelector('table.mrt-table')!;
  const rowIndexes = () =>
    [...table().querySelectorAll('tr')].map((tr) => tr.getAttribute('aria-rowindex'));

  it('states every row it shows, though it draws only those in view, and each drawn row its place', () => {
    const many: TableType = [
      {
        name: 'Region',
        type: 'str',
        values: Array.from({ length: 300 }, (_, i) => (i % 2 ? 'Asia' : 'Europe')),
      },
      { name: 'Sales', type: 'float', values: Array.from({ length: 300 }, (_, i) => i) },
    ];
    draw(settings([], []), { inReport: false, states: new Map(), table: many });
    expect(table().getAttribute('aria-rowcount')).toBe('301');
    expect(table().getAttribute('aria-colcount')).toBe('2');
    const drawn = rowIndexes();
    expect(drawn.length).toBeLessThan(301);
    expect(drawn).toEqual(drawn.map((_, i) => String(i + 1)));
    expect(
      [...table().querySelectorAll('tbody tr:first-child td')].map((td) =>
        td.getAttribute('aria-colindex')
      )
    ).toEqual(['1', '2']);
  });

  it('counts the rows of a group the viewer opens', async () => {
    draw(settings(['Region'], []), { inReport: false, states: new Map() });
    // The header's row and the two groups', under the expand column, Country and Sales
    expect(table().getAttribute('aria-rowcount')).toBe('3');
    expect(table().getAttribute('aria-colcount')).toBe('3');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!.click()
    );
    // Europe's three rows below it
    expect(table().getAttribute('aria-rowcount')).toBe('6');
    expect(rowIndexes()).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});

describe("the drill-down table's expand buttons", () => {
  // Each expand button's name and expanded state, the header's first
  const buttons = () =>
    [...container.querySelectorAll<HTMLButtonElement>('button.mrt-expand-all-button, button.mrt-expand-button')].map(
      (button) => [
        button.getAttribute('aria-label'),
        button.getAttribute('aria-expanded'),
      ]
    );

  it('say whether a group is open, and are named for what a click does', async () => {
    draw(settings(['Region'], []), { inReport: false, states: new Map() });
    expect(buttons()).toEqual([
      ['Expand all', 'false'],
      ['Expand', 'false'],
      ['Expand', 'false'],
    ]);

    await act(async () =>
      container.querySelector<HTMLButtonElement>('button.mrt-expand-button')!.click()
    );
    // Europe is open, with its three rows, which expand nothing and have no state
    expect(buttons()).toEqual([
      ['Expand all', 'false'],
      ['Collapse', 'true'],
      ['Expand', null],
      ['Expand', null],
      ['Expand', null],
      ['Expand', 'false'],
    ]);

    await act(async () =>
      container.querySelector<HTMLButtonElement>('button.mrt-expand-all-button')!.click()
    );
    expect(buttons()[0]).toEqual(['Collapse all', 'true']);
    expect(buttons().filter(([, open]) => open === 'true')).toHaveLength(3);
  });
});

describe("the drill-down table's name", () => {
  const labelledBy = () =>
    container.querySelector('table.mrt-table')!.getAttribute('aria-labelledby');

  it("is its widget's title, and none when the widget has no title", () => {
    const states: ViewStates = new Map();
    draw(settings([], []), { inReport: false, states, titleId: 'title-7' });
    expect(labelledBy()).toBe('title-7');
    draw(settings([], []), { inReport: false, states });
    expect(labelledBy()).toBeNull();
  });
});
