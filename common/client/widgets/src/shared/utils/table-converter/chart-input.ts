// What the pie, sunburst and tree map share: the check that a table fits the chart, a cell's label,
// a cell's part of a node's id, and whether a value cell sizes a slice or a node.
import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { RenderingError } from '@microquant/model/dashboards/types/RenderingError';

import { chartFormatGuidance, type ColumnsChart } from '../chart-format.ts';

/** Throws what `chart` needs, as a RenderingError, where `dataframe` doesn't fit it. */
export function assertFits(
  chart: ColumnsChart,
  dataframe: TableType,
  valueColName: string
) {
  const guidance = chartFormatGuidance(chart, dataframe, valueColName);
  if (guidance !== null) throw new RenderingError(guidance);
}

/**
 * How a chart names an index cell, such as cell-label.ts's `cellLabel`, which the widgets pass in
 * so that table-converter.ts, which forms load too, stays without the date libraries.
 */
export type CellLabel = (
  col: AnyColumnType | undefined,
  value: unknown
) => string;

/** A cell as plain text, and a missing one empty. */
export const plainLabel: CellLabel = (_col, value) =>
  value === null || value === undefined ? '' : String(value);

/**
 * A cell's part of a node's id: a date as its time, so two that a label shows the same, such as
 * two datetimes in one second, keep separate ids.
 */
export const keyOf = (value: unknown) =>
  value instanceof Date ? `${value.getTime()}` : String(value);

/**
 * Whether a value cell sizes a slice or a node: it's a finite number. A missing one has no size, nor
 * has NaN or an infinity, which a float column holds as the strings protobuf JSON writes, 'NaN',
 * 'Infinity' and '-Infinity': an infinite share of a whole would leave every other one none, and
 * the chart nothing to draw. The global isFinite reads those strings as the numbers.
 */
export const isSize = (value: unknown): boolean =>
  value !== null && value !== undefined && isFinite(value as number);
