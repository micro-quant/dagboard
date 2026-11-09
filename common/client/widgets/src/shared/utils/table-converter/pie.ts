// A table as the pie's slices: one for each row, named by its index.
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { assertFits, type CellLabel, isSize, plainLabel } from './chart-input.ts';

export function tableTypeToPieChartData(
  dataframe: TableType,
  valueColumnMap: {
    valueColName: string;
    colorValueColName: string;
  },
  label: CellLabel = plainLabel
) {
  const indexCols = dataframe.filter((col) => col.isIndex);
  const dataCols = dataframe.filter((col) => !col.isIndex);

  assertFits('pie', dataframe, valueColumnMap.valueColName);
  if (!indexCols[0] || !dataCols[0]) return [];

  const combinedIndexValues = indexCols[0].values.map((_, rowIndex) =>
    indexCols.map((col) => label(col, col.values[rowIndex])).join(', ')
  );

  const valueCol = dataCols.find(
    (col) => col.name === valueColumnMap.valueColName
  );
  const colorValueCol = dataCols.find(
    (col) => col.name === valueColumnMap.colorValueColName
  );

  if (!valueCol) return [];

  const data = valueCol.values
    .map((value, rowIndex) => ({
      name: combinedIndexValues[rowIndex % combinedIndexValues.length]!,
      y: value as number,
      custom: {
        row: rowIndex,
        valueColName: valueCol.name,
        colorValueColName: colorValueCol?.name,
        colorValue: colorValueCol
          ? (colorValueCol.values[rowIndex] as number)
          : undefined,
      },
    }))
    .filter((d) => isSize(d.y));

  const pieChartSeriesData = [
    {
      name: valueCol.name,
      data,
    },
  ];

  return pieChartSeriesData;
}
