// @vitest-environment jsdom
import { formatProblems } from '@microquant/contracts/json-schema';
import { widgetProblems } from '@microquant/contracts/widgets';
import { variableError } from '@microquant/model/dashboards/utils/variable-error';
import { createWidgetRegistry } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import { describe, expect, it, vi } from 'vitest';

import { defaultWidgets, type WidgetModule } from './index.ts';

// Every widget's folder, by its path
const folders = import.meta.glob<WidgetModule>(
  ['./inputs/*/index.ts', './visualizations/*/index.ts'],
  { eager: true, import: 'default' }
);

describe('the default widgets', () => {
  it("are every widget's folder, once", () => {
    expect(new Set(defaultWidgets)).toEqual(new Set(Object.values(folders)));
    expect(defaultWidgets).toHaveLength(Object.keys(folders).length);
  });

  it('say the kind of their folder, and only visualizations have a layout', () => {
    for (const [path, { config }] of Object.entries(folders)) {
      if (path.startsWith('./inputs/')) {
        expect(config.kind, path).toBe('input');
        expect(config.layout, path).toBeUndefined();
      } else {
        expect(config.kind, path).toBe('visualization');
        expect(config.layout, path).toEqual({
          col: expect.any(Number),
          row: expect.any(Number),
          w: expect.any(Number),
          h: expect.any(Number),
        });
      }
    }
  });

  it('have configs that are data: unchanged by JSON, and valid as the widget of a widget.json', () => {
    for (const { config } of defaultWidgets) {
      expect(JSON.parse(JSON.stringify(config)), config.subType).toEqual(
        config
      );
      expect(formatProblems(widgetProblems(config)), config.subType).toEqual(
        []
      );
    }
  });

  it('have one type each within a kind', () => {
    const registry = createWidgetRegistry(defaultWidgets);
    expect(registry.list('input')).toHaveLength(11);
    expect(registry.list('visualization')).toHaveLength(31);
  });

  it('each load a component', async () => {
    // Plotly makes a worker from a blob and draws on a canvas as it loads, which jsdom can't
    URL.createObjectURL ??= () => 'blob:jsdom';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    for (const { config, load } of defaultWidgets) {
      const { default: component } = await load();
      expect(component, config.subType).toBeTypeOf('function');
    }
  }, 60_000);

  it('load the charts on ECharts, and the Stock Chart on Lightweight Charts, since their Highcharts widgets are in @microquant/widgets-highcharts', async () => {
    const components = import.meta.glob<{ default: unknown }>(
      './visualizations/*/{echarts,lightweight}.tsx'
    );
    const charts = Object.keys(components).filter(
      (path) => path != './visualizations/stock-chart/echarts.tsx'
    );
    expect(charts).toHaveLength(16);
    for (const path of charts) {
      const folder = path.split('/')[2]!;
      const widget = folders[`./visualizations/${folder}/index.ts`]!;
      expect((await widget.load()).default, path).toBe(
        (await components[path]!()).default
      );
    }
  }, 60_000);
});

describe("the default widgets' rules", () => {
  const setting = (subType: string, name: string) => {
    const widget = defaultWidgets.find((w) => w.config.subType == subType)!;
    return widget.config.settings.find((s) => s.name == name)!;
  };

  it('check json settings and regular expressions by their type and format', () => {
    const config = setting('Line Chart', 'Config');
    expect(variableError(config, '{"a": 1}')).toBeUndefined();
    expect(variableError(config, '')).toBeUndefined();
    expect(variableError(config, '{a: 1}')).toMatch(/^Invalid JSON: /);
    const regexp = setting('Fan Chart', 'ID Column Regexp');
    expect(
      variableError(regexp, '^(?<symbol>.*)\\.(?<field>.*)$')
    ).toBeUndefined();
    expect(variableError(regexp, '(')).toBe('Must be a regular expression');
    // And the charts' Id Regex
    for (const chart of [
      'Line Chart',
      'Bar Chart',
      'Scatter Chart',
      'Timeseries Heatmap',
    ]) {
      const idRegex = setting(chart, 'Id Regex');
      expect(variableError(idRegex, idRegex.value), chart).toBeUndefined();
      expect(variableError(idRegex, '('), chart).toBe(
        'Must be a regular expression'
      );
    }
  });

  it("check Gauge's value format as its function did", () => {
    const format = setting('Gauge', 'Value Format');
    expect(variableError(format, '{y}')).toBeUndefined();
    expect(variableError(format, '{point.y:.2f} %')).toBeUndefined();
    expect(variableError(format, '')).toBe('Value format is required');
    expect(variableError(format, null)).toBe('Value format is required');
    expect(variableError(format, 'y')).toBe(
      'string must contain the following characters in the following order: `{ y }'
    );
  });

  it("check Image's sizes as its case-insensitive pattern did", () => {
    const old =
      /^(?:-?\d*\.?\d+)(px|em|rem|vw|vh|%)?$|^(auto|inherit|initial|unset)$/i;
    const width = setting('Image', 'Image Width');
    const height = setting('Image', 'Image Height');
    for (const size of [
      '100%',
      '12px',
      '1.5EM',
      '-3rem',
      '.5vw',
      '7',
      'Auto',
      'unset',
    ]) {
      expect(variableError(width, size), size).toBeUndefined();
      expect(variableError(height, size), size).toBeUndefined();
      expect(old.test(size), size).toBe(true);
    }
    for (const size of ['100 %', 'px', '1pt', 'large', '1e3px']) {
      expect(variableError(width, size), size).toBe('Invalid CSS size unit');
      expect(variableError(height, size), size).toBe('Invalid CSS size unit');
      expect(old.test(size), size).toBe(false);
    }
    // The width may be left empty, as before, and the height may not.
    expect(variableError(width, '')).toBeUndefined();
    expect(variableError(width, null)).toBeUndefined();
    expect(variableError(height, '')).toBe('Invalid CSS size unit');
  });
});
