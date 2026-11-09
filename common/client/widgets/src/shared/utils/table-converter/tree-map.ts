// A table as the tree map's points, a node for each of up to three index levels, the last of which
// holds the values, and its levels' layouts.
import type { MantineTheme } from '@mantine/core';
import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import {
  assertFits,
  type CellLabel,
  isSize,
  keyOf,
  plainLabel,
} from './chart-input.ts';

type FirstLevelNestedData = {
  id: string;
  name: string;
  custom?: {
    valueColName?: string;
  };
};

type MiddleLevelNestedData = {
  id: string;
  name: string;
  parent: string | null;
  custom?: {
    valueColName?: string;
  };
};

type LastLevelNestedData = {
  name: string;
  parent: string;
  value: number;
  custom?: {
    valueColName?: string;
    colorValueColName?: string;
    colorValue?: number;
  };
};

export type NestedData =
  | FirstLevelNestedData
  | MiddleLevelNestedData
  | LastLevelNestedData;

export function tableTypeToTreeMapDataAndLevels(
  dataframe: TableType,
  theme: MantineTheme,
  valueColumnMap: {
    valueColName: string;
    colorValueColName: string;
  },
  label: CellLabel = plainLabel
): {
  data: NestedData[];
  levels: Record<string, unknown>[];
} {
  const indexCols = dataframe.filter((col) => col.isIndex);
  const dataCols = dataframe.filter((col) => !col.isIndex);

  // Up to three levels, one for each index column: the last column's tiles hold the values, which
  // their parents' tiles sum
  const levelCols = indexCols.slice(0, 3);

  const valueCol = dataCols.find(
    (col) => col.name === valueColumnMap.valueColName
  );
  const colorValueCol = dataCols.find(
    (col) => col.name === valueColumnMap.colorValueColName
  );

  assertFits('treemap', dataframe, valueColumnMap.valueColName);
  if (!valueCol || !levelCols.length) return { data: [], levels: [] };

  const out: {
    id: string;
    parent: string;
    name: string;
    value?: number;
    custom?: {
      valueColName: string;
      colorValueColName?: string;
      colorValue?: number;
    };
  }[] = [];

  // A missing element, or an empty text, has no node
  const keyAt = (col: AnyColumnType, i: number) =>
    col.values[i] == null ? '' : keyOf(col.values[i]);

  // Each level's nodes after the levels above it: a parent once, for its first row, and a tile for
  // each row with a size
  levelCols.forEach((col, level) => {
    const last = level === levelCols.length - 1;
    const seen = new Set<string>();
    for (let i = 0; i < valueCol.values.length; i++) {
      const keys = levelCols.slice(0, level + 1).map((c) => keyAt(c, i));
      if (keys.some((key) => !key)) continue;
      const id = keys.join('|');
      const parent = keys.slice(0, -1).join('|');
      const name = label(col, col.values[i]);
      if (!last) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, parent, name });
        continue;
      }
      const raw = valueCol.values[i] as number | undefined;
      if (!isSize(raw)) continue;
      out.push({
        id,
        parent,
        name,
        value: raw,
        custom: {
          valueColName: valueCol.name,
          colorValueColName: colorValueCol?.name,
          colorValue: colorValueCol?.values[i] as number | undefined,
        },
      });
    }
  });

  const levels = indexCols.slice(0, -1).map((_, i) => ({
    level: i + 1,
    layoutAlgorithm: i === 0 ? 'sliceAndDice' : 'stripes',
    dataLabels: {
      enabled: true,
      align: 'left',
      verticalAlign: i === 0 ? 'top' : 'bottom',
      style: {
        fontSize: i === 0 ? theme.fontSizes.xl : theme.fontSizes.sm,
      },
    },
  }));

  return { data: out, levels };
}
