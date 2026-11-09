// The network graph's nodes and arcs, each from a table with a row for each.
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { tableTypeToRowArray } from './rows.ts';

/**
 * A node's size: 1 where it has none, and 0 where it's 0, such as a leaf's betweenness in a tree,
 * so that it's drawn the smallest, not the largest.
 */
const nodeSize = (size: unknown): number =>
  typeof size == 'number' && Number.isFinite(size) ? Math.abs(size) : 1;

export function tableTypeNodesToNetworkGraphData(
  dataframe: TableType,
  nodeSizeScaleFactor: number
) {
  const tableRows = tableTypeToRowArray(dataframe);

  const largestSize =
    tableRows?.reduce((acc, row) => {
      return Math.max(acc, nodeSize(row.size));
    }, 0) || 0;

  return tableRows
    ?.filter((node) => node.id != null)
    .map((node) => {
      return {
        id: node.id,
        name: node.id,
        color: node.color,

        marker: {
          radius:
            ((largestSize > 0 ? nodeSize(node.size) / largestSize : 0) + 1) *
            nodeSizeScaleFactor,
        },
        custom: {
          value: node.size,
        },
      };
    });
}

/**
 * An arc's weight as its width reads it, or undefined when it has none: a float column holds NaN
 * and the infinities as the text 'NaN', 'Infinity' and '-Infinity'
 */
const arcWeight = (weight: unknown): number | undefined =>
  typeof weight == 'number' && Number.isFinite(weight)
    ? Math.abs(weight)
    : undefined;

export function tableTypeArcsToNetworkGraphData(dataframe: TableType) {
  const tableRows = tableTypeToRowArray(dataframe);

  // The largest of the weights the arcs have, so that one missing doesn't lose them all
  const largestSize =
    tableRows?.reduce((acc, arc) => {
      return Math.max(acc, arcWeight(arc.weight) ?? 0);
    }, 0) || 0;

  return tableRows
    ?.filter((arc) => arc.start != null && arc.end != null)
    .map((arc) => {
      const weight = arcWeight(arc.weight);
      return {
        from: arc.start,
        to: arc.end,
        // An arc with no weight has no width, which the chart draws at its default, and arcs
        // whose weights are all 0 are as wide as the lightest
        width:
          weight === undefined
            ? NaN
            : ((largestSize > 0 ? weight / largestSize : 0) + 1) * 2,
        color: arc.color,
        custom: {
          length: arc.length,
          directed: arc.directed,
        },
      };
    });
}
