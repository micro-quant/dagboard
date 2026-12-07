// The skeleton of a workbook's dagboard that a conversion builds without the model: an input widget
// for each input the widgets can hold, with the workbook's value as its default, the tables'
// loaders, the input panel and one tab.

import { describe, expect, it } from 'vitest';
import { inputsOf, skeletonOf, type AnalysedInput } from '../../src/code-import/skeleton.ts';

const input = (id: string, type: string, value: AnalysedInput['value'], more: Partial<AnalysedInput> = {}): AnalysedInput =>
  ({ id, label: null, type, value, options: null, names: [], ...more });

describe('a workbook dagboard skeleton', () => {
  it("gives each kind of input its widget, with the workbook's value as its default, in the workbook's order", () => {
    const { dagboard, nodes, leftOut } = skeletonOf('sales', [
      input('Inputs!B3', 'number', 0.25, { label: 'Tax rate', names: ['Rate'] }),
      input('Inputs!B4', 'choice', 'North', { label: 'Region', options: ['North', 'South'] }),
      input('Inputs!B5', 'text', 'Q1', { names: ['Quarter'] }),
      input('Inputs!B6', 'boolean', true),
      input('Inputs!B7', 'date', '2024-03-31'),
      input('Inputs!B8', 'datetime', '2024-03-31T09:30:00'),
    ], []);
    expect(nodes).toEqual([
      { node: 1, input: 'Inputs!B3', widget: 'Float Input' },
      { node: 2, input: 'Inputs!B4', widget: 'Single Select' },
      { node: 3, input: 'Inputs!B5', widget: 'Text Input' },
      { node: 4, input: 'Inputs!B6', widget: 'Boolean Input' },
      { node: 5, input: 'Inputs!B7', widget: 'Date Picker' },
      { node: 6, input: 'Inputs!B8', widget: 'Date Picker' },
    ]);
    expect(leftOut).toEqual([]);
    expect(dagboard).toMatchObject({
      defaultValues: {
        1: { items: [{ value: { scalar: { float: 0.25 } } }] },
        2: { items: [{ value: { scalar: { string: 'North' } } }] },
        3: { items: [{ value: { scalar: { string: 'Q1' } } }] },
        4: { items: [{ value: { scalar: { bool: true } } }] },
        // A date alone is at noon, so no time zone moves it to another day
        5: { items: [{ value: { scalar: { timestamp: '2024-03-31T12:00:00Z' } } }] },
        6: { items: [{ value: { scalar: { timestamp: '2024-03-31T09:30:00Z' } } }] },
      },
      tabs: [{ name: 'sales', inputPanel: {}, outputPanels: [] }],
    });
    // Each widget is labelled with the input's label, else its defined name, else its cell
    const { inputPanel } = dagboard as { inputPanel: { inputWidgets: { widget: { id: number; label: string; widgetSubtype: string } }[] } };
    expect(inputPanel.inputWidgets.map(({ widget }) => [widget.id, widget.label, widget.widgetSubtype])).toEqual([
      [1, 'Tax rate', 'Float Input'], [2, 'Region', 'Single Select'], [3, 'Quarter', 'Text Input'],
      [4, 'Inputs!B6', 'Boolean Input'], [5, 'Inputs!B7', 'Date Picker'], [6, 'Inputs!B8', 'Date Picker'],
    ]);
    // A choice offers only its options
    expect((dagboard as { dag: { nodes: Record<string, unknown> } }).dag.nodes[2]).toEqual({
      widget: {
        inputs: [{
          name: 'Selections',
          spec: { dataType: { series: { container: 'LIST', values: 'STRING' } }, fixture: { series: { index: {}, values: { strings: { items: ['North', 'South'] } } } } },
        }],
        outputs: [{ spec: { dataType: { scalar: 'STRING' } } }],
      },
    });
    expect(inputPanel.inputWidgets[1]).toMatchObject({ widget: { jsonSettings: { 'Allow Creation of New Selections': false } } });
  });

  it('leaves to the model the inputs no widget holds, and the values that their widget can\'t take', () => {
    const { nodes, leftOut, dagboard } = skeletonOf('book', [
      input('A!B1', 'time', '09:30:00'),
      input('A!B2', 'error', '#DIV/0!'),
      input('A!B3', 'choice', 'East', { options: ['North', 'South'] }),
      input('A!B4', 'date', 'not a date'),
      input('A!B5', 'number', 'twelve'),
      input('A!B6', 'number', 12),
    ], []);
    expect(leftOut).toEqual([
      { input: 'A!B1', type: 'time' }, { input: 'A!B2', type: 'error' }, { input: 'A!B3', type: 'choice' },
      { input: 'A!B4', type: 'date' }, { input: 'A!B5', type: 'number' },
    ]);
    expect(nodes).toEqual([{ node: 1, input: 'A!B6', widget: 'Float Input' }]);
    expect(Object.keys((dagboard as { dag: { nodes: object } }).dag.nodes)).toEqual(['1']);
  });

  it("puts each table's loader after the inputs, with its brick's outputs", () => {
    const { nodes, dagboard } = skeletonOf('sales', [input('Inputs!B3', 'number', 0.25)], [
      { table: 'Orders!A1:F21', functionId: 'load_orders', outputs: [{ name: '', dataType: { dataframe: {} } }] },
      { table: 'Returns!A1:C9', functionId: 'load_returns', outputs: [{ name: 'rows', dataType: { dataframe: {} } }] },
    ]);
    expect(nodes.slice(1)).toEqual([
      { node: 2, table: 'Orders!A1:F21', brick: 'load_orders' },
      { node: 3, table: 'Returns!A1:C9', brick: 'load_returns' },
    ]);
    const { dag } = dagboard as { dag: { nodes: Record<string, unknown>; arcs: unknown[] } };
    expect(dag.nodes[2]).toEqual({ function: { functionId: 'load_orders', inputs: [], outputs: [{ spec: { dataType: { dataframe: {} } } }] } });
    expect(dag.nodes[3]).toEqual({ function: { functionId: 'load_returns', inputs: [], outputs: [{ name: 'rows', spec: { dataType: { dataframe: {} } } }] } });
    expect(dag.arcs).toEqual([]);
  });

  it("reads the inputs of an analysis, and none of one that isn't", () => {
    const analysis = JSON.stringify({ inputs: [input('Inputs!B3', 'number', 0.25), { id: 7 }], tables: [] });
    expect(inputsOf(analysis)).toEqual([input('Inputs!B3', 'number', 0.25)]);
    expect(inputsOf('{"inputs": "none"}')).toEqual([]);
    expect(inputsOf('not JSON')).toEqual([]);
  });
});
