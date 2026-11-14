// The widget catalogue that the widget_catalog operation answers from: the built-in widgets, as
// ai/widget-catalog.json lists them, generated from their configs in @microquant/widgets, and the
// widget packages the user or the org installed, each with the data type a widget node declares
// for each of its slots.
import catalog from '../../ai/widget-catalog.json' with { type: 'json' };
import type { ValueSchema } from '../json-schema.ts';
import type { ManifestSlot, ManifestWidget, WidgetManifest } from '../widgets.ts';
import type { JsonSchema } from './operations.ts';

/** A widget's input or output slot. */
export interface WidgetSlot {
  name: string;
  type: string;
  container: string;
  /** The mq.type_system.DataType a widget node declares for the slot, as studio writes it. */
  dataType: JsonSchema;
  defaultValue?: unknown;
  fixtureValue?: unknown;
  /** The rules its value must meet, as a JSON Schema. */
  schema?: ValueSchema;
}

/** A widget setting, stored in Widget.jsonSettings under its name. */
export interface WidgetSetting {
  name: string;
  type: string;
  container: string;
  value?: unknown;
  options?: unknown[];
  /** The rules its value must meet, as a JSON Schema. */
  schema?: ValueSchema;
  info?: { description?: string; citations?: { sourceName: string; sourceUrl: string }[] };
  [key: string]: unknown;
}

/**
 * One widget of the generated catalogue, as its config in @microquant/widgets describes it: the
 * widget part of a widget.json (widgets.ts), with each slot's dataType.
 */
export interface Widget {
  kind: 'input' | 'visualization';
  subType: string;
  icon: string;
  inputs: WidgetSlot[];
  outputs: WidgetSlot[];
  settings: WidgetSetting[];
  /** A visualization widget's default size and place, in grid units. */
  layout?: { col: number; row: number; w: number; h: number };
  [key: string]: unknown;
}

/** Every widget in the generated catalogue, sorted by subtype. */
export const widgetCatalog: readonly Widget[] = catalog.widgets as Widget[];

// A slot's scalar type, as mq.type_system names it
const SCALAR_TYPES: Record<string, string> = {
  str: 'STRING', bool: 'BOOL', int: 'INT', float: 'FLOAT', date: 'DATE', datetime: 'DATETIME', html: 'HTML', markdown: 'MARKDOWN',
  bytes: 'BYTES', unknown: 'UNKNOWN',
};

/**
 * The mq.type_system.DataType a widget node declares for a slot of this type and container, as
 * studio writes it (model's toDataType), which the catalogue gives each slot.
 */
export function slotDataType({ type, container }: Pick<ManifestSlot, 'type' | 'container'>): JsonSchema {
  const values = SCALAR_TYPES[type];
  if (values === undefined) throw new Error(`a slot can't have the type ${JSON.stringify(type)}`);
  switch (container) {
    case 'scalar':
      return { scalar: values };
    case 'series':
      return { series: { values, container: 'SERIES', index: [] } };
    case 'array':
      return { series: { values, container: 'LIST', index: [] } };
    case 'dataframe':
      return { dataframe: { arrays: [], colsIndex: [], rowsIndex: [] } };
    case 'multimap':
      return { multimap: { values, container: 'MULTIMAP' } };
    case 'scalarmap':
      return { multimap: { values, container: 'MAP' } };
    default:
      throw new Error(`a slot can't have the container ${JSON.stringify(container)}`);
  }
}

/**
 * An installed widget package's entry in the catalogue: its manifest's widget, with
 * each slot's dataType, as the built-in widgets' entries are, and the package it comes from, with
 * its description, and whether it's the workspace's own, which the model may change.
 */
export function installedWidgetEntry(manifest: WidgetManifest, own = false): Widget {
  const slots = (list: ManifestSlot[]) => list.map((slot) => ({ ...slot, dataType: slotDataType(slot) }));
  const widget: ManifestWidget = manifest.widget;
  const { name, version, license, repository, description } = manifest;
  return {
    ...widget,
    inputs: slots(widget.inputs),
    outputs: slots(widget.outputs),
    package: { name, version, license, repository, ...(description !== undefined && { description }), own },
  };
}

/**
 * The result of the widget_catalog operation.
 * @param subtypes the widgets to describe, or null for every widget
 * @param installed the entries of the widget packages the user or the org installed, which the
 *   catalogue gives beside the built-in widgets, from installedWidgetEntry
 * @throws on an unknown subtype, naming the valid ones so the model can correct itself
 */
export function describeWidgets(subtypes: readonly string[] | null, installed: readonly Widget[] = []): { widgets: Widget[] } {
  const all = [...widgetCatalog, ...installed].sort((a, b) => (a.subType < b.subType ? -1 : a.subType > b.subType ? 1 : 0));
  if (subtypes === null) return { widgets: all };
  const unknown = subtypes.filter((s) => !all.some((w) => w.subType === s));
  if (unknown.length > 0) {
    throw new Error(
      `unknown widget subtypes: ${unknown.map((s) => JSON.stringify(s)).join(', ')}. ` +
        `The widgets are: ${all.map((w) => w.subType).join(', ')}.`,
    );
  }
  return { widgets: all.filter((w) => subtypes.includes(w.subType)) };
}
