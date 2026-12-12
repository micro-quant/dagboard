// What an engine fills in a dagboard that a model wrote without what it can derive, and the
// instructions that ask the model for that form only where the engine turns engine_fills on.

import { readFileSync } from 'node:fs';
import { equals, fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { instructionSections, instructionsMarkdown, operationIn, operations, sectionIn, sectionMarkdown, widgetCatalog } from '../src/ai.ts';
import { bricksToFill, fillDagboard, LAYOUT_MODE_COLUMNS, type DagboardFillSources } from '../src/dagboard-fill.ts';
import { APP_VARIANTS } from '../src/mcp-app.ts';
import { DagboardSchema, type Dagboard, type DagboardJson, type VisualizationWidget_Layout } from '../shared/ts/dagboard_pb.ts';
import { FunctionMetadataSchema, type FunctionMetadataJson } from '../shared/ts/faasd_pb.ts';
import { DataTypeSchema, type DataTypeJson } from '../shared/ts/type_system_pb.ts';
import { NodeSchema } from '../shared/ts/dag_pb.ts';

const parse = (json: unknown): Dagboard => fromJson(DagboardSchema, json as JsonValue);
const FLOAT: DataTypeJson = { scalar: 'FLOAT' };
const SERIES: DataTypeJson = { series: { values: 'FLOAT', container: 'SERIES', index: [] } };

// A brick with two inputs, one with a default and one with an input fixture, which a node never
// copies, and a named output beside its main one
const ROLLING: FunctionMetadataJson = {
  inputs: [
    { name: 'prices', spec: { dataType: SERIES } },
    { name: 'window', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '20' } }, fixture: { scalar: { int: '5' } } } },
  ],
  outputs: [{ name: '', dataType: SERIES }, { name: 'count', dataType: FLOAT }],
};
const sources = (bricks: Record<string, FunctionMetadataJson> = { rolling: ROLLING }): DagboardFillSources => ({
  bricks: new Map(Object.entries(bricks).map(([id, metadata]) => [id, fromJson(FunctionMetadataSchema, metadata as JsonValue)])),
  widgets: widgetCatalog,
});
// The node that the instructions without engine_fills ask the model to write for the brick: every
// input in order, with its dataType and defaultValue but no fixture, and every output
const ROLLING_NODE = {
  function: {
    functionId: 'rolling',
    inputs: [
      { name: 'prices', spec: { dataType: SERIES } },
      { name: 'window', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '20' } } } },
    ],
    outputs: [{ name: '', spec: { dataType: SERIES } }, { name: 'count', spec: { dataType: FLOAT } }],
  },
};

const filled = (json: unknown, from = sources()): DagboardJson => toJson(DagboardSchema, fillDagboard(parse(json), from)) as DagboardJson;
const nodeOf = (json: unknown, id: number) => filled(json).dag?.nodes?.[id];
// A node as protobuf JSON gives it, without the fields that hold their defaults
const node = (json: unknown) => toJson(NodeSchema, fromJson(NodeSchema, json as JsonValue));

// The JSON block under a section's "## Minimal dagboard"
function minimalDagboard(markdown: readonly string[]): string {
  const start = markdown.indexOf('## Minimal dagboard') + 2;
  return markdown.slice(start, markdown.indexOf('```', start)).join('\n');
}

describe('fillDagboard', () => {
  it("gives a function node that names its brick and no slots the brick's inputs, in order, with their data types and defaults but no fixture, and every output", () => {
    const dagboard = { dag: { nodes: { 1: { function: { functionId: 'rolling' } } } } };
    expect(bricksToFill(parse(dagboard))).toEqual(['rolling']);
    expect(nodeOf(dagboard, 1)).toEqual(node(ROLLING_NODE));
  });

  it("keeps the fixture a node gives one input, and fills that input's data type and the brick's other slots", () => {
    const fixture = { scalar: { int: '50' } };
    const dagboard = { dag: { nodes: { 1: { function: { functionId: 'rolling', inputs: [{ name: 'window', spec: { fixture } }] } } } } };
    expect(nodeOf(dagboard, 1)).toEqual(node({
      function: {
        ...ROLLING_NODE.function,
        inputs: [ROLLING_NODE.function.inputs[0], { name: 'window', spec: { dataType: { scalar: 'INT' }, defaultValue: { scalar: { int: '20' } }, fixture } }],
      },
    }));
  });

  it('keeps the slots a node gives as given, for validation to report where they differ from its brick', () => {
    // A slot the brick doesn't have: the node's slots are its own, and nothing is added
    const misnamed = { function: { functionId: 'rolling', inputs: [{ name: 'price', spec: { dataType: SERIES } }], outputs: [{ name: 'total', spec: { dataType: FLOAT } }] } };
    // A slot with its own data type, which differs from the brick's
    const retyped = { function: { functionId: 'rolling', inputs: [{ name: 'prices', spec: { dataType: FLOAT } }, ROLLING_NODE.function.inputs[1]], outputs: ROLLING_NODE.function.outputs } };
    const dagboard = { dag: { nodes: { 1: misnamed, 2: retyped, 3: ROLLING_NODE } } };
    expect(filled(dagboard).dag?.nodes).toEqual({ 1: node(misnamed), 2: node(retyped), 3: node(ROLLING_NODE) });
    // A brick the engine couldn't find leaves its node as it is
    expect(nodeOf({ dag: { nodes: { 1: { function: { functionId: 'nope' } } } } }, 1)).toEqual({ function: { functionId: 'nope' } });
    expect(bricksToFill(parse({ dag: { nodes: { 1: ROLLING_NODE, 2: { function: { functionId: 'nope' } } } } }))).toEqual(['nope']);
  });

  it("gives a widget node with no slots its widget's, from the catalogue, named and typed exactly as widget_catalog gives them", () => {
    const dagboard = {
      dag: { nodes: { 1: { widget: {} }, 2: { widget: {} }, 3: { widget: { inputs: [{ name: 'Selections', spec: { fixture: { series: { values: { strings: { items: ['a', 'b'] } } } } } }] } } } },
      inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input' } }, { widget: { id: 3, widgetSubtype: 'Single Select' } }] },
      tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 2, widgetSubtype: 'Line Chart' } }] }] }],
    };
    const nodes = fillDagboard(parse(dagboard), sources()).dag!.nodes;
    for (const [id, subtype] of [[1, 'Float Input'], [2, 'Line Chart'], [3, 'Single Select']] as const) {
      const widget = widgetCatalog.find((w) => w.subType === subtype)!;
      const node = nodes[id]!.union;
      expect(node.case).toBe('widget');
      if (node.case !== 'widget') continue;
      for (const [slots, catalogued] of [[node.value.inputs, widget.inputs], [node.value.outputs, widget.outputs]] as const) {
        expect(slots.map(({ name }) => name), subtype).toEqual(catalogued.map(({ name }) => name));
        slots.forEach(({ spec }, i) => expect(equals(DataTypeSchema, spec!.dataType!, fromJson(DataTypeSchema, catalogued[i]!.dataType as JsonValue)), subtype).toBe(true));
      }
    }
    // The constant the model gave the Single Select stays
    expect(toJson(DagboardSchema, fillDagboard(parse(dagboard), sources())).dag?.nodes?.[3]?.widget?.inputs?.[0]?.spec?.fixture).toEqual(dagboard.dag.nodes[3].widget.inputs![0]!.spec.fixture);
  });

  it('derives every built-in layout mode from mode "4" alone, each within its grid and with no two widgets of a panel overlapping', () => {
    const halves = [{ width: 6, height: 4 }, { column: 6, width: 6, height: 4 }, { row: 4, width: 12, height: 3 }, { row: 7, column: 9, width: 3, height: 1 }];
    const dagboard = {
      tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: halves.map((layout, i) => ({ widget: { id: i + 1, widgetSubtype: 'Line Chart' }, layoutByLayoutmode: { 4: layout } })) }] }],
    };
    const widgets = fillDagboard(parse(dagboard), sources()).tabs[0]!.outputPanels[0]!.visualizationWidgets;
    for (const { layoutByLayoutmode } of widgets) {
      expect(Object.keys(layoutByLayoutmode).map(Number)).toEqual([1, 2, 3, 4, 5, 6]);
    }
    expectGrids(widgets.map(({ layoutByLayoutmode }) => layoutByLayoutmode));
    // Mode "4" stays as given; the narrow grids give each half-width chart the whole width, stacked in its order
    expect(widgets.map(({ layoutByLayoutmode }) => place(layoutByLayoutmode[4]!))).toEqual([[0, 0, 6, 4], [0, 6, 6, 4], [4, 0, 12, 3], [7, 9, 3, 1]]);
    expect(widgets.map(({ layoutByLayoutmode }) => place(layoutByLayoutmode[2]!))).toEqual([[0, 0, 6, 4], [4, 0, 6, 4], [8, 0, 6, 3], [11, 4, 2, 1]]);
    expect(widgets.map(({ layoutByLayoutmode }) => place(layoutByLayoutmode[5]!))).toEqual([[0, 0, 8, 4], [0, 8, 8, 4], [4, 0, 16, 3], [7, 12, 4, 1]]);
  });

  it("sizes a widget with no layout mode by the catalogue's default size in every mode, placed where it overlaps no other widget of its panel", () => {
    const subtypes = ['Line Chart', 'Table', 'Float Output', 'Line Chart', 'Table'];
    const dagboard = {
      tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: subtypes.map((widgetSubtype, i) => ({ widget: { id: i + 1, widgetSubtype } })) }] }],
    };
    const widgets = fillDagboard(parse(dagboard), sources()).tabs[0]!.outputPanels[0]!.visualizationWidgets;
    widgets.forEach(({ layoutByLayoutmode }, i) => {
      const { w, h } = widgetCatalog.find((widget) => widget.subType === subtypes[i])!.layout!;
      for (const mode of [1, 2, 3, 4, 5, 6]) {
        expect([layoutByLayoutmode[mode]!.width, layoutByLayoutmode[mode]!.height], `${subtypes[i]} in mode ${mode}`).toEqual([Math.min(w, LAYOUT_MODE_COLUMNS[mode]!), h]);
      }
    });
    expectGrids(widgets.map(({ layoutByLayoutmode }) => layoutByLayoutmode));
  });

  it('keeps the layout modes a widget gives, all six of them, as given', () => {
    const modes = { 1: { width: 1, height: 3 }, 2: { width: 6, height: 3 }, 3: { column: 2, width: 6, height: 3 }, 4: { row: 1, width: 7, height: 5, minimumWidth: 2 }, 5: { width: 9, height: 2 }, 6: { width: 16, height: 6 } };
    const dagboard = { tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 1, widgetSubtype: 'Table' }, layoutByLayoutmode: modes }] }] }] };
    expect(filled(dagboard).tabs?.[0]?.outputPanels?.[0]?.visualizationWidgets?.[0]?.layoutByLayoutmode).toEqual(modes);
  });

  it('fills a minimal dagboard into the dagboard the instructions without engine_fills ask for, written out in full, which it leaves as it is', () => {
    // A brick's node, an input widget that feeds it, and two half-width charts in mode "4"
    const minimal = {
      dag: {
        nodes: { 1: { widget: {} }, 2: { function: { functionId: 'rolling' } }, 3: { widget: {} }, 4: { widget: {} } },
        arcs: [{ source: { nodeId: 2 }, target: { nodeId: 3 } }, { source: { nodeId: 2 }, target: { nodeId: 4 } }],
      },
      inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input', label: 'Window' } }] },
      tabs: [{
        name: 'Tab 1',
        outputPanels: [{
          visualizationWidgets: [
            { widget: { id: 3, widgetSubtype: 'Line Chart' }, layoutByLayoutmode: { 4: { width: 6, height: 4 } } },
            { widget: { id: 4, widgetSubtype: 'Line Chart' }, layoutByLayoutmode: { 4: { column: 6, width: 6, height: 4 } } },
          ],
        }],
      }],
      settings: { layoutModes: { report: { orientation: 'LANDSCAPE', size: 'A4' } }, refreshOnInputChange: true },
      defaultValues: { 1: { items: [{ value: { scalar: { float: 20 } } }] } },
    };
    const layout = (row: number, column: number, width: number, height: number) => ({ row, column, width, height, minimumWidth: 0, minimumHeight: 0 });
    const chartSlots = (id: number) => ({
      inputs: [{ name: '', spec: { dataType: SERIES } }],
      outputs: widgetCatalog.find((w) => w.subType === 'Line Chart')!.outputs.map(({ name, dataType }) => ({ name, spec: { dataType } })),
      id,
    });
    const full = {
      dag: {
        nodes: {
          1: { widget: { inputs: [], outputs: [{ name: '', spec: { dataType: FLOAT } }] } },
          2: ROLLING_NODE,
          3: { widget: { inputs: chartSlots(3).inputs, outputs: chartSlots(3).outputs } },
          4: { widget: { inputs: chartSlots(4).inputs, outputs: chartSlots(4).outputs } },
        },
        arcs: [{ source: { nodeId: 2, slotKey: '' }, target: { nodeId: 3, slotKey: '' } }, { source: { nodeId: 2, slotKey: '' }, target: { nodeId: 4, slotKey: '' } }],
        outputSlotAliases: {},
      },
      subdagboardSelector: [],
      inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input', label: 'Window' } }], mergeInputsWithParent: false },
      tabs: [{
        name: 'Tab 1',
        description: '',
        outputPanels: [{
          title: '',
          description: '',
          collapsible: false,
          visualizationWidgets: [
            { widget: { id: 3, widgetSubtype: 'Line Chart' }, layoutByLayoutmode: { 1: layout(0, 0, 1, 4), 2: layout(0, 0, 6, 4), 3: layout(0, 0, 8, 4), 4: layout(0, 0, 6, 4), 5: layout(0, 0, 8, 4), 6: layout(0, 0, 8, 4) } },
            { widget: { id: 4, widgetSubtype: 'Line Chart' }, layoutByLayoutmode: { 1: layout(4, 0, 1, 4), 2: layout(4, 0, 6, 4), 3: layout(4, 0, 8, 4), 4: layout(0, 6, 6, 4), 5: layout(0, 8, 8, 4), 6: layout(0, 8, 8, 4) } },
          ],
        }],
      }],
      modals: [],
      settings: {
        layoutModes: {
          report: {
            orientation: 'LANDSCAPE', size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, header: { left: '', center: '', right: '' }, footer: { left: '', center: '', right: '' },
          },
          customLayouts: [],
        },
        customCss: '',
        refreshOnInputChange: true,
        automaticRefreshTimeout: 0,
        hideRefreshButton: false,
      },
      defaultValues: { 1: { items: [{ name: '', value: { scalar: { float: 20 } } }] } },
    };
    const fromMinimal = fillDagboard(parse(minimal), sources());
    expect(toJson(DagboardSchema, fromMinimal)).toEqual(toJson(DagboardSchema, parse(full)));
    expect(equals(DagboardSchema, fromMinimal, parse(full))).toBe(true);
    expect(equals(DagboardSchema, fillDagboard(parse(full), sources()), parse(full))).toBe(true);
    expect(bricksToFill(parse(full))).toEqual([]);
  });
});

describe('the instructions of engine_fills', () => {
  const file = (id: string) => JSON.parse(readFileSync(new URL(`../ai/instructions/${id}.json`, import.meta.url), 'utf8')) as { markdown: string[] };
  const dagboards = instructionSections.find(({ id }) => id === 'dagboards')!;

  it('show a "Minimal dagboard" with no default value, which the engine fills into the one the instructions without it show', () => {
    const slim = minimalDagboard(sectionIn(dagboards, APP_VARIANTS).markdown);
    const full = minimalDagboard(dagboards.markdown);
    expect(slim).not.toMatch(/:\s*(0|""|\[\]|\{\}|false)\s*[,}\]]/);
    expect(full).toContain('"margins": {"top": 0, "bottom": 0, "left": 0, "right": 0}');
    // Read as the engine reads it, parsed and filled, it's the same dagboard
    const engine = { bricks: new Map(), widgets: widgetCatalog };
    expect(equals(DagboardSchema, fillDagboard(parse(JSON.parse(slim)), engine), parse(JSON.parse(full)))).toBe(true);
    expect(equals(DagboardSchema, fillDagboard(parse(JSON.parse(full)), engine), parse(JSON.parse(full)))).toBe(true);
  });

  it('ask for the slim form only where the engine turns engine_fills on, and leave the sections as their files have them without it, as the multi-user edition reads them', () => {
    // Without the variant, the dagboards and layout sections are their files', which ask the model to write everything out
    for (const id of ['dagboards', 'layout']) {
      expect(instructionsMarkdown([id])).toBe(sectionMarkdown({ ...instructionSections.find((s) => s.id === id)!, markdown: file(id).markdown }));
    }
    const without = instructionsMarkdown(['dagboards', 'layout']);
    expect(without).toContain("  - Copy the slots from the brick's metadata (list_functions or get_function) as studio does:");
    expect(without).toContain("Take each slot's name and `dataType` from widget_catalog, exactly.");
    expect(without).toContain('- **Give every visualization widget all six built-in keys.**');
    expect(without).toContain('  "dag": {"nodes": {}, "arcs": [], "outputSlotAliases": {}},');
    // With it, the model names bricks and widgets, gives mode "4", and leaves out the rest
    const slim = instructionsMarkdown(['dagboards', 'layout', 'apps'], APP_VARIANTS);
    expect(slim).toContain('  - Give a function node its `functionId` alone, such as `{"function": {"functionId": "double"}}`');
    expect(slim).toContain('Write each as `{"widget": {}}`: the engine fills its slots from widget_catalog');
    expect(slim).toContain('- **Give mode `"4"` alone, unless another mode must differ.**');
    expect(slim).not.toMatch(/Copy the slots|all six built-in keys|Build function nodes from the bricks' metadata|"outputSlotAliases": \{\}/);
    expect(slim.length).toBeLessThan(instructionsMarkdown(['dagboards', 'layout', 'apps'], ['compute_validates']).length);
  });

  it('let compute_dag, save_dagboard and validate_dagboard read the bricks they fill nodes from, after Validate as compute_validates has it', () => {
    const operation = (name: string, variants: readonly string[]) => operationIn(operations.find((op) => op.name === name)!, variants);
    expect(operation('compute_dag', APP_VARIANTS).gatewayMethods).toEqual(['mq.faasd.FunctionService/GetFunction', 'mq.dag.DagService/Validate', 'mq.dag.DagService/Compute']);
    expect(operation('save_dagboard', APP_VARIANTS).gatewayMethods).toEqual([
      'mq.faasd.FunctionService/GetFunction', 'mq.dag.DagService/Validate', 'mq.object_store.SimpleObjectStore/GetMetadata', 'mq.object_store.SimpleObjectStore/PutObject',
    ]);
    expect(operation('validate_dagboard', APP_VARIANTS).gatewayMethods).toEqual(['mq.faasd.FunctionService/GetFunction', 'mq.dag.DagService/Validate']);
    for (const name of ['compute_dag', 'save_dagboard', 'validate_dagboard']) {
      const description = operation(name, APP_VARIANTS).description;
      // compute_validates' behaviour, which these descriptions repeat
      expect(description).toContain(name === 'validate_dagboard' ? "so you don't need this before them" : "bad node's ID, code and message");
      expect(description).not.toMatch(/complete dagboard/);
      expect(operation(name, ['compute_validates']).description).toMatch(/complete dagboard/);
    }
  });

  it("replace the template's run of lines through its last line, and refuse a section that lacks that line", () => {
    const changed = sectionIn(dagboards, ['engine_fills']).markdown;
    expect(changed.slice(changed.indexOf('## Minimal dagboard'))).toEqual([
      '## Minimal dagboard',
      '```json',
      '{',
      '  "tabs": [{"name": "Tab 1"}],',
      '  "settings": {',
      '    "layoutModes": {"report": {"orientation": "LANDSCAPE", "size": "A4"}},',
      '    "refreshOnInputChange": true',
      '  }',
      // The lines after the run, from the template's last line on, are the section's own
      ...dagboards.markdown.slice(dagboards.markdown.indexOf('  "defaultValues": {}') + 1),
    ]);
    const cut = { ...dagboards, markdown: dagboards.markdown.filter((line) => line !== '  "defaultValues": {}') };
    expect(() => sectionIn(cut, ['engine_fills'])).toThrow(
      'a variant replaces lines through one that the instruction section dagboards doesn\'t have once after   "dag": {"nodes": {}, "arcs": [], "outputSlotAliases": {}},:   "defaultValues": {}',
    );
  });
});

const place = (layout: VisualizationWidget_Layout) => [layout.row, layout.column, layout.width, layout.height];

// Every built-in mode of every widget within its grid, and no two of them overlapping
function expectGrids(layouts: readonly { [mode: number]: VisualizationWidget_Layout }[]): void {
  for (const mode of [1, 2, 3, 4, 5, 6]) {
    const places = layouts.map((byMode) => byMode[mode]!);
    for (const [i, a] of places.entries()) {
      expect(a.width, `mode ${mode}`).toBeGreaterThan(0);
      expect(a.column + a.width, `mode ${mode}`).toBeLessThanOrEqual(LAYOUT_MODE_COLUMNS[mode]!);
      for (const b of places.slice(i + 1)) {
        const overlap = a.row < b.row + b.height && b.row < a.row + a.height && a.column < b.column + b.width && b.column < a.column + a.width;
        expect(overlap, `mode ${mode}: ${JSON.stringify(place(a))} and ${JSON.stringify(place(b))}`).toBe(false);
      }
    }
  }
}
