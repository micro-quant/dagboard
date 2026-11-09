// A table as the sunburst's points, a node for each of up to three index levels, the last of which
// holds the values, and its levels' styles.
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import {
  assertFits,
  type CellLabel,
  isSize,
  keyOf,
  plainLabel,
} from './chart-input.ts';

export function tableTypeToSunburstDataAndLevels(
  dataframe: TableType,
  valueColumnMap: { valueColName: string; colorValueColName: string },
  label: CellLabel = plainLabel
) {
  const indexCols = dataframe.filter((c) => c.isIndex);
  const dataCols = dataframe.filter((c) => !c.isIndex);

  // Up to three rings, one for each index column: the innermost ring is the first column's, and the
  // last column's ring, the outermost, holds the values, which its parents' arcs sum
  const levelCols = indexCols.slice(0, 3);
  const valueCol = dataCols.find(
    (c) => c.name === valueColumnMap.valueColName
  )!;
  const colorCol = dataCols.find(
    (c) => c.name === valueColumnMap.colorValueColName
  );

  assertFits('sunburst', dataframe, valueColumnMap.valueColName);
  if (!valueCol || !levelCols.length) return { data: [], levels: [] };

  type Node = {
    id: string;
    parent: string;
    name: string;
    value?: number;
    custom: {
      valueColName: string;
      colorValueColName?: string;
      colorValue?: number;
    };
  };
  const rows = levelCols[0]!.values.length;
  // Each ring's nodes after the inner ones', a node once for its first row. A missing label has no
  // node, so its rows are left out of that ring and the ones outside it, and a row with no size has
  // no outermost node
  const data = levelCols.flatMap((col, level) => {
    const outermost = level === levelCols.length - 1;
    const seen = new Set<string>();
    const nodes: Node[] = [];
    for (let i = 0; i < rows; i++) {
      const path = levelCols.slice(0, level + 1).map((c) => c.values[i]);
      if (path.some((v) => v == null)) continue;
      const rawValue = valueCol.values[i] as number | undefined;
      if (outermost && !isSize(rawValue)) continue;
      const keys = path.map(keyOf);
      const id = keys.join('|');
      if (seen.has(id)) continue;
      seen.add(id);
      nodes.push({
        id,
        parent: keys.slice(0, -1).join('|'),
        name: label(col, path[level]),
        ...(outermost
          ? {
              value: rawValue,
              custom: {
                valueColName: valueCol.name,
                colorValueColName: colorCol?.name,
                colorValue: colorCol?.values[i] as number | undefined,
              },
            }
          : { custom: { valueColName: valueCol.name } }),
      });
    }
    return nodes;
  });

  const levels = [
    {
      level: 1,
      levelIsConstant: false,
      dataLabels: {
        filter: {
          property: 'outerArcLength',
          operator: '>',
          value: 64,
        },
      },
    },
    {
      level: 2,
      colorByPoint: true,
      colorVariation: {
        key: 'brightness',
        to: -0.5,
      },
    },
    {
      level: 3,
      colorVariation: {
        key: 'brightness',
        to: 0.5,
      },
    },
  ];

  return { data, levels };
}
