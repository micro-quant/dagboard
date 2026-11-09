// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type { ECElementEvent } from 'echarts/core';
import { createRoot } from 'react-dom/client';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import type { EChartProps } from '../../shared/custom/EChart.tsx';
import type { PieChartVizWidgetProps } from './config.ts';
import PieChartWidget, {
  pieChartOption,
  selectedRowOf,
  showsLegend,
  sliceLabel,
} from './echarts.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The chart as the widget gives it, whose clicks the tests send
const chart = vi.hoisted(() => ({
  props: undefined as EChartProps | undefined,
}));
vi.mock('../../shared/custom/EChart.tsx', () => ({
  default: (props: EChartProps) => {
    chart.props = props;
    return null;
  },
}));

const LOOK: ChartLook = {
  colors: ['#111111', '#222222'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

const DATA = {
  slices: [
    { name: 'Equities', value: 45, row: 0, colorValue: 1.5 },
    { name: '<Bonds>', value: 25, row: 2 },
  ],
  valueName: 'value',
  colorValueName: 'color_value',
};

type Option = {
  legend?: unknown;
  tooltip: { formatter: (p: { dataIndex: number }) => string };
  series: {
    radius: string[];
    selectedMode: string;
    data: { name: string; value: number }[];
    label: {
      show: boolean;
      formatter: (p: { dataIndex: number; percent: number }) => string;
    };
  }[];
};

describe('pieChartOption', () => {
  it('draws a slice for each value, which a click selects, without a legend or labels', () => {
    const option = pieChartOption(DATA, {}, LOOK) as unknown as Option;
    const [series] = option.series;
    expect(series!.data).toEqual([
      { name: 'Equities', value: 45 },
      { name: '<Bonds>', value: 25 },
    ]);
    expect(series!.selectedMode).toBe('single');
    expect(series!.radius).toEqual(['0%', '90%']);
    expect(series!.label.show).toBe(false);
    expect(option.legend).toBeUndefined();
  });

  it("describes its slices' values and shares to screen readers, as ECharts' text gives neither", () => {
    const option = pieChartOption(DATA, {}, LOOK) as unknown as {
      aria: { enabled: boolean; label: { description: string } };
    };
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Pie chart of value with 2 slices. Slices: Equities: 45 (64.3%); <Bonds>: 25 (35.7%).'
    );
  });

  it("gives a slice's name, value and color value in its tooltip", () => {
    const option = pieChartOption(DATA, {}, LOOK) as unknown as Option;
    expect(option.tooltip.formatter({ dataIndex: 0 })).toBe(
      '<span style="font-size: 0.8em">Equities</span><br/><b>value:</b> 45<br/><b>color_value:</b> 1.5'
    );
    expect(option.tooltip.formatter({ dataIndex: 1 })).toContain(
      '&lt;Bonds&gt;'
    );
    // Without a color value column, the tooltip has no line for it
    const plain = pieChartOption(
      { ...DATA, colorValueName: undefined },
      {},
      LOOK
    ) as unknown as Option;
    expect(plain.tooltip.formatter({ dataIndex: 0 })).not.toContain(
      'color_value'
    );
  });

  it("takes the Config's data labels and inner size", () => {
    const config = {
      plotOptions: {
        pie: { innerSize: '50%', showInLegend: true },
        series: {
          dataLabels: {
            enabled: true,
            format: '{point.name}: {point.percentage:.1f} %',
          },
        },
      },
    };
    const option = pieChartOption(DATA, config, LOOK) as unknown as Option;
    const [series] = option.series;
    expect(series!.radius).toEqual(['40%', '80%']);
    expect(series!.label.show).toBe(true);
    expect(series!.label.formatter({ dataIndex: 0, percent: 64.2857 })).toBe(
      'Equities: 64.3 %'
    );
    // The legend is EChart's, in HTML
    expect(option.legend).toBeUndefined();
    expect(showsLegend(config)).toBe(true);
    expect(showsLegend({})).toBe(false);
    expect(
      showsLegend({ plotOptions: { series: { showInLegend: true } } })
    ).toBe(true);
  });
});

describe('sliceLabel', () => {
  it('writes the name, the percentage and the value in a Highcharts format, and the name without one', () => {
    const slice = DATA.slices[0]!;
    expect(sliceLabel(undefined, slice, 64)).toBe('Equities');
    expect(sliceLabel('{key}: {y}', slice, 64)).toBe('Equities: 45');
    expect(sliceLabel('{percentage:.0f}%', slice, 64.4)).toBe('64%');
  });

  it('writes the percentage and the value in the chosen formats', async () => {
    const slice = DATA.slices[0]!;
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    try {
      expect(sliceLabel('{point.name}: {point.percentage:.1f} %', slice, 33.333)).toBe('Equities: 33,3 %');
      expect(sliceLabel('{y:.2f}', slice, 64)).toBe('45,00');
    } finally {
      await chooseLocale(ENGLISH);
    }
  });
});

describe('the Pie Chart on ECharts', () => {
  it("sends a clicked slice's row as the Selected Point, past a row without a value", () => {
    const table = [
      {
        name: 'asset',
        type: 'str',
        isIndex: true,
        values: ['Equities', 'Cash', 'Bonds'],
      },
      { name: 'value', type: 'float', values: [45, NaN, 25] },
    ] as TableType;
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
    const onWidgetUpdate = vi.fn();
    const root = createRoot(document.createElement('div'));
    act(() =>
      root.render(
        <MantineProvider>
          <PieChartWidget
            label=""
            disabled={false}
            required={false}
            inputs={{ '': table }}
            settings={
              {
                Config: '{}',
                CSS: '',
                'Value Column Name': 'value',
                'Color Value Column Name': 'color_value',
              } as PieChartVizWidgetProps['settings']
            }
            outputs={{} as PieChartVizWidgetProps['outputs']}
            onWidgetUpdate={onWidgetUpdate}
          />
        </MantineProvider>
      )
    );
    expect(chart.props!.legend).toBe(false);
    // Bonds, the second slice, is the table's third row
    chart.props!.onPointClick!({ dataIndex: 1 } as ECElementEvent, undefined!);
    expect(onWidgetUpdate).toHaveBeenCalledWith({
      'Selected Point': [
        { name: 'asset', type: 'str', isIndex: true, values: ['Bonds'] },
        { name: 'value', type: 'float', values: [25] },
      ],
    });
    act(() => root.unmount());
  });
});

describe("the Pie Chart's selected slice", () => {
  const table = [
    {
      name: 'asset',
      type: 'str',
      isIndex: true,
      values: ['Equities', 'Cash', 'Bonds'],
    },
    { name: 'value', type: 'float', values: [45, NaN, 25] },
    {
      name: 'since',
      type: 'date',
      values: [
        new Date('2024-01-01T00:00:00Z'),
        new Date('2024-02-01T00:00:00Z'),
        new Date('2024-03-01T00:00:00Z'),
      ],
    },
  ] as TableType;
  // Bonds' row, as a Selected Point read back from a saved dagboard holds it: other objects
  const bonds = [
    { name: 'asset', type: 'str', isIndex: true, values: ['Bonds'] },
    { name: 'value', type: 'float', values: [25] },
    {
      name: 'since',
      type: 'date',
      values: [new Date('2024-03-01T00:00:00Z')],
    },
  ] as TableType;

  it('is found by its row, and none for no selection or a row the table no longer has', () => {
    expect(selectedRowOf(table, bonds)).toBe(2);
    expect(selectedRowOf(table, undefined)).toBeUndefined();
    expect(selectedRowOf(table, [])).toBeUndefined();
    expect(
      selectedRowOf(
        table,
        table.map((col) => ({ ...col, values: [] })) as TableType
      )
    ).toBeUndefined();
    expect(
      selectedRowOf(table, [
        { ...bonds[0]!, values: ['Gold'] },
        ...bonds.slice(1),
      ] as TableType)
    ).toBeUndefined();
  });

  it('is drawn pulled out by the option, whatever drew the pie before', () => {
    const option = pieChartOption(DATA, {}, LOOK, 2) as unknown as Option;
    expect(option.series[0]!.data).toEqual([
      { name: 'Equities', value: 45 },
      { name: '<Bonds>', value: 25, selected: true },
    ]);
  });

  function draw(selected: TableType | undefined) {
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
    const onWidgetUpdate = vi.fn();
    const root = createRoot(document.createElement('div'));
    act(() =>
      root.render(
        <MantineProvider>
          <PieChartWidget
            label=""
            disabled={false}
            required={false}
            inputs={{ '': table }}
            settings={
              {
                Config: '{}',
                CSS: '',
                'Value Column Name': 'value',
                'Color Value Column Name': 'color_value',
              } as PieChartVizWidgetProps['settings']
            }
            outputs={
              (selected === undefined
                ? {}
                : { 'Selected Point': selected }) as PieChartVizWidgetProps['outputs']
            }
            onWidgetUpdate={onWidgetUpdate}
          />
        </MantineProvider>
      )
    );
    return { onWidgetUpdate, unmount: () => act(() => root.unmount()) };
  }

  it('is pulled out when the pie draws with it selected, as after a reload', () => {
    const { unmount } = draw(bonds);
    const option = chart.props!.option as unknown as Option;
    expect(option.series[0]!.data[1]).toMatchObject({ selected: true });
    unmount();
  });

  it('clears the selection when clicked again', () => {
    const { onWidgetUpdate, unmount } = draw(bonds);
    // Bonds, the second slice, is the table's third row
    chart.props!.onPointClick!({ dataIndex: 1 } as ECElementEvent, undefined!);
    expect(onWidgetUpdate).toHaveBeenCalledWith({
      'Selected Point': table.map((col) => ({ ...col, values: [] })),
    });
    // Another slice is selected in its place
    chart.props!.onPointClick!({ dataIndex: 0 } as ECElementEvent, undefined!);
    expect(onWidgetUpdate.mock.lastCall![0]['Selected Point'][0].values).toEqual(
      ['Equities']
    );
    unmount();
  });
});
