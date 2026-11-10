// @vitest-environment jsdom
// jsdom provides the browser globals that Mantine reads as the widget loads.
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { MantineProvider, type TreeNodeData } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TreeVizWidgetProps } from './config.ts';
import { WidgetTitleIdProvider } from '../../shared/widget-title.ts';
import TreeWidget, { convertTableToTreeData, nodeLabel } from './widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(async () => {
  await chooseLocale(ENGLISH);
});

const labels = (nodes: TreeNodeData[]) => nodes.map(({ label }) => label);

describe("the Tree's labels", () => {
  it('shows a date as its day, and groups the rows of one day', () => {
    const day = (d: number) => new Date(Date.UTC(2024, 0, d));
    const table = [
      {
        name: 'day',
        type: 'date',
        isIndex: true,
        values: [day(1), day(1), day(2)],
      },
      { name: 'what', type: 'str', values: ['a', 'b', 'c'] },
    ] as TableType;

    const tree = convertTableToTreeData(table);
    expect(labels(tree)).toEqual(['Jan 01 2024', 'Jan 02 2024']);
    expect(labels(tree[0]!.children!)).toEqual(['a', 'b']);
  });

  it('shows a datetime in the chosen time zone', async () => {
    // 20:30 on Oct 28 in UTC: 05:30 on Oct 29 in Tokyo
    const evening = new Date(Date.UTC(2026, 9, 28, 20, 30));
    const column = { name: 'at', type: 'datetime', values: [evening] };

    expect(nodeLabel(column as TableType[number], evening)).toBe(
      'Oct 28 2026, 20:30:00'
    );
    await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
    expect(nodeLabel(column as TableType[number], evening)).toBe(
      'Oct 29 2026, 05:30:00'
    );
  });

  it('shows a float without float noise, in the chosen number format', async () => {
    const column = { name: 'x', type: 'float', values: [] };
    expect(nodeLabel(column as TableType[number], 0.1 + 0.2)).toBe('0.3');
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    expect(nodeLabel(column as TableType[number], 1234.5)).toBe('1.234,5');
  });

  it('shows other values as text, and a missing one as nothing', () => {
    const ints = { name: 'year', type: 'int', values: [] };
    const strs = { name: 's', type: 'str', values: [] };
    expect(nodeLabel(ints as TableType[number], 2024)).toBe('2024');
    expect(nodeLabel(strs as TableType[number], 'abc')).toBe('abc');
    expect(nodeLabel(strs as TableType[number], null)).toBe('');
  });
});

// A table of two levels
const REGIONS = [
  { name: 'Region', type: 'str', values: ['Europe', 'Europe', 'Asia'] },
  { name: 'Country', type: 'str', values: ['France', 'Germany', 'Japan'] },
] as TableType;

// Draws the widget with `table`, two levels by default, its first node picked when it has one, and
// gives the page's element and a way to remove it
function drawTree(
  onWidgetUpdate: TreeVizWidgetProps['onWidgetUpdate'] = () => {},
  titleId?: string,
  table: TableType = REGIONS
) {
  window.matchMedia ??= vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        MantineProvider,
        { stylesTransform: emotionTransform },
        createElement(
          MantineEmotionProvider,
          null,
          createElement(
            WidgetTitleIdProvider,
            { value: titleId },
            createElement(TreeWidget, {
              label: '',
              disabled: false,
              required: false,
              settings: { CSS: '' },
              inputs: { '': table },
              outputs: {
                Selection: table[0]
                  ? ([{ ...table[0], values: ['Europe'] }] as TableType)
                  : [],
                'Selected Column': table[0] ? 0 : null,
                'Selected Row': table[0] ? 0 : null,
              },
              onWidgetUpdate,
            })
          )
        )
      )
    )
  );
  return {
    container,
    remove: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('the Tree widget from the keyboard', () => {
  it('tells which node is picked, by aria-selected', () => {
    const { container, remove } = drawTree();
    const items = [
      ...container.querySelectorAll<HTMLElement>('[role=treeitem]'),
    ];
    expect(
      items.map((item) => [
        item.getAttribute('data-value'),
        item.getAttribute('aria-selected'),
      ])
    ).toEqual([
      ['col0-row0', 'true'],
      ['col0-row2', 'false'],
    ]);
    remove();
  });

  it('picks the focused node with Enter, as a click on its name does', () => {
    const onWidgetUpdate = vi.fn();
    const { container, remove } = drawTree(onWidgetUpdate);
    const asia = container.querySelector<HTMLElement>(
      '[role=treeitem][data-value="col0-row2"]'
    )!;
    act(() => {
      asia.focus();
      asia.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(onWidgetUpdate).toHaveBeenCalledWith({
      Selection: [{ name: 'Region', type: 'str', values: ['Asia'] }],
      'Selected Column': 0,
      'Selected Row': 2,
    });
    remove();
  });

  it('leaves the chevrons out of the Tab order, which the arrows replace', () => {
    const { container, remove } = drawTree();
    const chevrons = [
      ...container.querySelectorAll('button[aria-label="Expand or collapse"]'),
    ];
    expect(chevrons).toHaveLength(2);
    for (const chevron of chevrons)
      expect(chevron.getAttribute('tabindex')).toBe('-1');
    remove();
  });
});

describe('the Tree widget', () => {
  it('fills its card and scrolls in it, as the card cuts off what overflows it', () => {
    const { container, remove } = drawTree();
    const tree = container.querySelector<HTMLElement>('[data-tree-root]')!;
    expect(tree.style.overflow).toBe('auto');
    expect(tree.style.height).toBe('100%');
    remove();
  });
});

describe("the Tree widget's name", () => {
  it("is the widget's title, as a tree needs a name", () => {
    const { container, remove } = drawTree(undefined, 'widget-7-title');
    const tree = container.querySelector('[role=tree]')!;
    expect(tree.getAttribute('aria-labelledby')).toBe('widget-7-title');
    remove();
  });

  it('refers to no title when the widget is drawn with none', () => {
    const { container, remove } = drawTree();
    const tree = container.querySelector('[role=tree]')!;
    expect(tree.hasAttribute('aria-labelledby')).toBe(false);
    remove();
  });
});

describe('the Tree widget with no rows', () => {
  it.each([
    ['no columns', [] as TableType],
    [
      'columns of no rows',
      [
        { name: 'Region', type: 'str', values: [] },
        { name: 'Country', type: 'str', values: [] },
      ] as TableType,
    ],
  ])(
    'says it has no records for a table of %s, rather than an empty tree',
    (_, table) => {
      const { container, remove } = drawTree(undefined, undefined, table);
      expect(container.querySelector('[role=tree]')).toBeNull();
      expect(container.textContent).toContain('No records to display');
      remove();
    }
  );

  it('draws the tree once the table has rows', () => {
    const { container, remove } = drawTree();
    expect(
      container.querySelectorAll('[role=treeitem]').length
    ).toBeGreaterThan(0);
    expect(container.textContent).not.toContain('No records to display');
    remove();
  });
});
