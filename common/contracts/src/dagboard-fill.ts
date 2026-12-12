// What an engine fills in a dagboard before it validates, computes or saves it, so that a model
// may leave out what the engine can derive and the stored dagboard is still as complete as one
// written out in full:
// - a function node's slots, from its brick's metadata: every input, in order, with its data type
//   and default but no fixture, and every output;
// - a widget node's slots, from the widget catalogue, for the widget its panel entry names;
// - a visualization widget's built-in layout modes that it leaves out, derived from those it gives,
//   or from the catalogue's default size when it gives none;
// - the empty messages that a dagboard written out in full has: its dag, its input panel, an output
//   panel when no tab has one, and the printed report's margins, header and footer.
// A slot the node gives with its data type, and a layout mode the widget gives, stay as given, so a
// slot that differs from its brick's is still reported where it was before. Filling is pure: the
// caller fetches the bricks' metadata that bricksToFill names, and passes the catalogue's widgets.

import { clone, create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import type { Widget } from './ai/widget-catalog.ts';
import {
  DAGSchema, InputSpecSchema, NamedInputSpecSchema, NamedOutputSpecSchema, OutputSpecSchema, type NamedInputSpec, type NamedOutputSpec, type Node,
} from '../shared/ts/dag_pb.ts';
import {
  DagboardSchema, HeaderFooterSectionsSchema, InputPanelSchema, OutputPanelSchema, PageMarginsSchema, VisualizationWidget_LayoutSchema,
  type Dagboard, type InputPanel, type OutputPanel, type VisualizationWidget_Layout, type Widget as PanelWidget,
} from '../shared/ts/dagboard_pb.ts';
import type { FunctionMetadata } from '../shared/ts/faasd_pb.ts';
import { DataTypeSchema, type DataType } from '../shared/ts/type_system_pb.ts';
import { ValueSchema, type Value } from '../shared/ts/wire_types_pb.ts';

/** The built-in layout modes, by key, and each one's grid columns: xsmall to xlarge, then the printed report. */
export const LAYOUT_MODE_COLUMNS: Readonly<Record<number, number>> = { 1: 1, 2: 6, 3: 8, 4: 12, 5: 16, 6: 16 };

/** What fillDagboard reads slots and sizes from. */
export interface DagboardFillSources {
  /** The metadata of the bricks the function nodes name, by function id; a node whose brick isn't here keeps its slots. */
  bricks: ReadonlyMap<string, FunctionMetadata>;
  /** The widget catalogue, as widget_catalog gives it, the installed widgets among them. */
  widgets: readonly Widget[];
}

// A grid size where the catalogue gives none
const DEFAULT_SIZE = { w: 4, h: 4 };
const MODES = Object.keys(LAYOUT_MODE_COLUMNS).map(Number);
// On a grid this narrow or narrower, a widget at least half as wide as the grid it's derived from
// takes the whole width, so a chart stays readable on a small screen
const NARROW_GRID = 8;

/**
 * The function ids whose bricks' metadata fillDagboard needs: those of the function nodes that
 * leave out a slot or a slot's data type.
 */
export function bricksToFill(dagboard: Dagboard): string[] {
  const ids = new Set<string>();
  for (const node of Object.values(dagboard.dag?.nodes ?? {})) {
    if (node.union.case === 'function' && node.union.value.functionId !== '' && leavesOutSlots(node.union.value)) {
      ids.add(node.union.value.functionId);
    }
  }
  return [...ids];
}

/**
 * A copy of the dagboard with what its model left out filled in: its nodes' slots, from their
 * bricks and the widget catalogue, its visualization widgets' layout modes, and the empty messages
 * of a dagboard written out in full. A dagboard written out in full comes back equal to itself.
 */
export function fillDagboard(dagboard: Dagboard, { bricks, widgets }: DagboardFillSources): Dagboard {
  const filled = clone(DagboardSchema, dagboard);
  filled.dag ??= create(DAGSchema);
  filled.inputPanel ??= create(InputPanelSchema);
  const firstTab = filled.tabs[0];
  if (firstTab !== undefined && filled.tabs.every((tab) => tab.outputPanels.length === 0)) {
    firstTab.outputPanels.push(create(OutputPanelSchema));
  }
  const report = filled.settings?.layoutModes?.report;
  if (report !== undefined) {
    report.margins ??= create(PageMarginsSchema);
    report.header ??= create(HeaderFooterSectionsSchema);
    report.footer ??= create(HeaderFooterSectionsSchema);
  }

  const subtypes = panelSubtypes(filled);
  for (const [id, node] of Object.entries(filled.dag.nodes)) {
    fillNode(node, Number(id), bricks, widgets, subtypes);
  }
  const outputPanels = [...filled.tabs.flatMap((tab) => tab.outputPanels), ...filled.modals];
  for (const panel of outputPanels) {
    fillLayouts(panel, widgets);
  }
  return filled;
}

function fillNode(node: Node, id: number, bricks: DagboardFillSources['bricks'], widgets: readonly Widget[], subtypes: ReadonlyMap<number, string>): void {
  if (node.union.case === 'function') {
    const fn = node.union.value;
    const brick = bricks.get(fn.functionId);
    if (brick === undefined) return;
    fn.inputs = filledInputs(fn.inputs, brick.inputs.map(({ name, spec }) => ({ name, dataType: spec?.dataType, defaultValue: spec?.defaultValue })));
    fn.outputs = filledOutputs(fn.outputs, brick.outputs.map(({ name, dataType }) => ({ name, dataType })));
  } else if (node.union.case === 'widget') {
    const subtype = subtypes.get(id);
    const widget = widgets.find((w) => w.subType === subtype);
    if (widget === undefined) return;
    const slot = ({ name, dataType }: Widget['inputs'][number]) => ({ name, dataType: fromJson(DataTypeSchema, dataType as JsonValue) });
    node.union.value.inputs = filledInputs(node.union.value.inputs, widget.inputs.map(slot));
    node.union.value.outputs = filledOutputs(node.union.value.outputs, widget.outputs.map(slot));
  }
}

const leavesOutSlots = ({ inputs, outputs }: { inputs: NamedInputSpec[]; outputs: NamedOutputSpec[] }): boolean =>
  inputs.length === 0 || outputs.length === 0 || [...inputs, ...outputs].some(({ spec }) => spec?.dataType === undefined);

/** A slot as its brick or its widget declares it. */
interface Slot {
  name: string;
  dataType?: DataType;
  defaultValue?: Value;
}

// Whether the node's slots are its own: one the source doesn't have, or a name given twice. The
// engine then keeps them as given, so the slot that differs is reported as it was before.
function ownSlots(given: readonly { name: string }[], source: readonly Slot[]): boolean {
  const names = given.map(({ name }) => name);
  return new Set(names).size !== names.length || names.some((name) => !source.some((slot) => slot.name === name));
}

// The source's inputs, in its order: each that the node gives with its data type as given, and the
// others with the source's data type and default, keeping a fixture the node gives
function filledInputs(given: NamedInputSpec[], source: readonly Slot[]): NamedInputSpec[] {
  if (ownSlots(given, source)) return given;
  return source.map(({ name, dataType, defaultValue }) => {
    const input = given.find((slot) => slot.name === name);
    if (input?.spec?.dataType !== undefined) return input;
    const fixture = input?.spec?.fixture;
    const kept = input?.spec?.defaultValue;
    return create(NamedInputSpecSchema, {
      name,
      spec: create(InputSpecSchema, {
        dataType: dataType && clone(DataTypeSchema, dataType),
        defaultValue: kept ?? (defaultValue && clone(ValueSchema, defaultValue)),
        fixture,
      }),
    });
  });
}

// The source's outputs, in its order: each that the node gives with its data type as given, the
// others with the source's data type
function filledOutputs(given: NamedOutputSpec[], source: readonly Slot[]): NamedOutputSpec[] {
  if (ownSlots(given, source)) return given;
  return source.map(({ name, dataType }) => {
    const output = given.find((slot) => slot.name === name);
    if (output?.spec?.dataType !== undefined) return output;
    return create(NamedOutputSpecSchema, { name, spec: create(OutputSpecSchema, { dataType: dataType && clone(DataTypeSchema, dataType) }) });
  });
}

// The subtype of the widget that each widget node backs, by node id, from the panels' entries
function panelSubtypes(dagboard: Dagboard): Map<number, string> {
  const subtypes = new Map<number, string>();
  const add = (widget: PanelWidget | undefined) => {
    if (widget !== undefined && !subtypes.has(widget.id)) subtypes.set(widget.id, widget.widgetSubtype);
  };
  const inputPanel = (panel: InputPanel | undefined) => panel?.inputWidgets.forEach(({ widget }) => add(widget));
  const outputPanel = (panel: OutputPanel) => {
    inputPanel(panel.inputPanel);
    for (const { widget, inputPanel: own } of panel.visualizationWidgets) {
      add(widget);
      inputPanel(own);
    }
  };
  inputPanel(dagboard.inputPanel);
  for (const tab of dagboard.tabs) {
    inputPanel(tab.inputPanel);
    tab.outputPanels.forEach(outputPanel);
  }
  dagboard.modals.forEach(outputPanel);
  return subtypes;
}

/** A widget's place on one mode's grid. */
interface Place {
  row: number;
  column: number;
  width: number;
  height: number;
}

const overlaps = (a: Place, b: Place): boolean =>
  a.row < b.row + b.height && b.row < a.row + a.height && a.column < b.column + b.width && b.column < a.column + a.width;

// Each built-in mode a panel's widget leaves out. A widget that gives some modes gets each other one
// from the mode it gives whose grid is nearest in columns, scaled to the mode's grid, at the same
// row, then moved down below any widget it would overlap. A widget that gives none gets the
// catalogue's default size in every mode, at the first place on the grid where it overlaps none.
function fillLayouts(panel: OutputPanel, widgets: readonly Widget[]): void {
  const entries = panel.visualizationWidgets.map((entry, index) => {
    const given = MODES.filter((mode) => entry.layoutByLayoutmode[mode] !== undefined);
    const catalogued = widgets.find((w) => w.subType === entry.widget?.widgetSubtype)?.layout;
    const size = catalogued !== undefined && catalogued.w > 0 && catalogued.h > 0 ? catalogued : DEFAULT_SIZE;
    return { entry, index, given, size };
  });
  for (const mode of MODES) {
    const columns = LAYOUT_MODE_COLUMNS[mode]!;
    const placed: Place[] = entries.flatMap(({ entry }) => entry.layoutByLayoutmode[mode] ?? []);
    const derived = entries
      .filter(({ given }) => given.length > 0 && !given.includes(mode))
      .map(({ entry, index, given }) => {
        const source = sourceMode(mode, given);
        return { entry, index, from: entry.layoutByLayoutmode[source]!, place: scaled(entry.layoutByLayoutmode[source]!, source, mode) };
      })
      .sort((a, b) => a.from.row - b.from.row || a.from.column - b.from.column || a.index - b.index);
    for (const { entry, place } of derived) {
      for (let over = placed.filter((other) => overlaps(place, other)); over.length > 0; over = placed.filter((other) => overlaps(place, other))) {
        place.row = Math.max(...over.map((other) => other.row + other.height));
      }
      placed.push(place);
      entry.layoutByLayoutmode[mode] = create(VisualizationWidget_LayoutSchema, place);
    }
    for (const { entry, size } of entries.filter(({ given }) => given.length === 0)) {
      const place = firstFree({ row: 0, column: 0, width: Math.min(size.w, columns), height: size.h }, columns, placed);
      placed.push(place);
      entry.layoutByLayoutmode[mode] = create(VisualizationWidget_LayoutSchema, place);
    }
  }
}

// The mode to derive `mode` from: the report from xlarge and xlarge from the report, as their grids
// are the same, otherwise the given mode whose grid is nearest in columns, the wider on a tie
function sourceMode(mode: number, given: readonly number[]): number {
  if (mode === 6 && given.includes(5)) return 5;
  if (mode === 5 && given.includes(6)) return 6;
  const distance = (other: number) => Math.abs(LAYOUT_MODE_COLUMNS[other]! - LAYOUT_MODE_COLUMNS[mode]!);
  return [...given].sort((a, b) => distance(a) - distance(b) || LAYOUT_MODE_COLUMNS[b]! - LAYOUT_MODE_COLUMNS[a]!)[0]!;
}

// A layout of one mode, scaled to another's grid: as wide in proportion, and the whole width on a
// narrow grid for a widget at least half as wide as its own grid, within the grid, at the same row
function scaled(layout: VisualizationWidget_Layout, from: number, to: number): Place {
  const fromColumns = LAYOUT_MODE_COLUMNS[from]!;
  const columns = LAYOUT_MODE_COLUMNS[to]!;
  const ratio = columns / fromColumns;
  const wide = columns <= NARROW_GRID && columns < fromColumns && 2 * layout.width >= fromColumns;
  const width = wide ? columns : Math.min(columns, Math.max(1, Math.round(layout.width * ratio)));
  const column = Math.max(0, Math.min(columns - width, Math.round(layout.column * ratio)));
  return { row: Math.max(0, layout.row), column, width, height: Math.max(1, layout.height) };
}

// The first place, row by row and then column by column, where a widget of this size overlaps none placed
function firstFree(size: Place, columns: number, placed: readonly Place[]): Place {
  for (let row = 0; ; row++) {
    for (let column = 0; column + size.width <= columns; column++) {
      const place = { ...size, row, column };
      if (!placed.some((other) => overlaps(place, other))) return place;
    }
  }
}
