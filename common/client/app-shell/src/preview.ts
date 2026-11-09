// A dagboard's picture: its first chart, drawn small and without text from the values its
// widget was given, so that a card shows it without computing the dagboard. The single-user app's
// samples' build draws each sample's from its snapshot (@microquant/samples' pack.ts), and the app
// each dagboard's when it's saved after a compute (home/previews.ts). It draws lines, candles, bars,
// a heatmap's cells, a sunburst's or a pie's rings and a regression chart's points, in the app's
// chart colours, which read on a light and a dark tile; a dagboard whose charts are none of
// these, or have no values, has no picture.

import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { DagboardJson, VisualizationWidgetJson } from '@microquant/contracts/shared/dagboard';
import type { ValueJson } from '@microquant/contracts/shared/wire_types';

import { bars, histogram } from './preview/bars.ts';
import { type Drawn, PREVIEW_HEIGHT, PREVIEW_WIDTH, type PreviewChart } from './preview/draw.ts';
import { heatmap } from './preview/heatmap.ts';
import { candles, lines } from './preview/lines.ts';
import { points } from './preview/points.ts';
import { rings } from './preview/rings.ts';
import { columnsOf, frameColumns } from './preview/values.ts';

export type { PreviewChart } from './preview/draw.ts';

export interface Preview {
  chart: PreviewChart;
  /** An SVG of 240 × 100 with no background, so the card's tile shows through. */
  svg: string;
}

/**
 * How a widget's chart is drawn, by its subtype: the first input's value, as the kind of chart it is,
 * or the inputs it names.
 */
const DRAWERS: Record<string, (value: ValueJson, input: (name: string) => ValueJson | undefined) => Drawn | undefined> = {
  'Line Chart': (value) => lines(columnsOf(value)),
  'Fan Chart': (value) => lines(columnsOf(value)),
  'Stock Chart': (value) => candles(columnsOf(value)),
  'Bar Chart': (value) => bars(columnsOf(value)[0]?.values ?? []),
  Histogram: (value) => bars(histogram(columnsOf(value)[0]?.values ?? [])),
  'Single Histogram': (value) => bars(histogram(columnsOf(value)[0]?.values ?? [])),
  Heatmap: (value) => value.dataframe && heatmap(frameColumns(value.dataframe)),
  'Sunburst Chart': (value) => value.dataframe && rings(value.dataframe),
  'Pie Chart': (value) => value.dataframe && rings(value.dataframe),
  'Regression Chart': (_, input) => points(input('X'), input('Y')),
};

/**
 * The dagboard's picture: the first of its charts, in the order of its tabs, its panels and their
 * layout, that `results` has values for and that can be drawn. `results` holds each widget's inputs,
 * as a compute's or a snapshot's do.
 */
export function dagboardPreview(dagboard: DagboardJson, results: DagResultsJson): Preview | undefined {
  const byId = new Map((results.results ?? []).map((node) => [node.id ?? 0, node]));
  for (const { id, subtype } of charts(dagboard)) {
    const items = byId.get(id)?.inputs?.items ?? [];
    const value = items[0]?.value;
    const drawn = value && DRAWERS[subtype]!(value, (name) => items.find((item) => item.name === name)?.value);
    if (drawn) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}" fill="none">${drawn.body}</svg>`;
      return { chart: drawn.chart, svg };
    }
  }
  return undefined;
}

/** The dagboard's widgets that are charts this draws, in the order the dagboard shows them. */
function charts(dagboard: DagboardJson): { id: number; subtype: string }[] {
  return (dagboard.tabs ?? []).flatMap((tab) => (tab.outputPanels ?? []).flatMap((panel) =>
    [...(panel.visualizationWidgets ?? [])].sort((a, b) => compare(place(a), place(b))).flatMap(({ widget }) => {
      const subtype = widget?.widgetSubtype ?? '';
      return widget?.id !== undefined && subtype in DRAWERS ? [{ id: widget.id, subtype }] : [];
    })));
}

// Where the widget is in its panel's widest layout: its row, then its column
function place({ layoutByLayoutmode = {} }: VisualizationWidgetJson): [number, number] {
  const modes = Object.keys(layoutByLayoutmode).map(Number);
  const layout = modes.length > 0 ? layoutByLayoutmode[Math.max(...modes)] : undefined;
  return [layout?.row ?? 0, layout?.column ?? 0];
}

const compare = ([rowA, columnA]: [number, number], [rowB, columnB]: [number, number]) => rowA - rowB || columnA - columnB;
