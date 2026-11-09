// A table's rows: the rows a selection picks, and each row as its cells by their columns' names.
import type {
  AnyColumnType,
  ScalarTypeValues,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

export function filterTableTypeByIndexes(
  dataframe: TableType,
  selectedIndexes: number[]
): TableType {
  return dataframe.map((col) => {
    return {
      ...col,
      values: col.values.filter((_, i) => selectedIndexes.includes(i)),
    } as AnyColumnType;
  });
}

/**
 * The table's rows, each its cells by their columns' names, its index's too. A row is a node when
 * it has an id, or an arc when it has its ends, whatever its other cells hold, so none is skipped:
 * a node of size 0 indexed by its id is still a node
 */
export function tableTypeToRowArray(dataframe: TableType) {
  return dataframe[0]?.values.map((_, i) => {
    const row: Record<string, ScalarTypeValues> = {};
    for (const col of dataframe) {
      row[col.name] = col.values[i] as ScalarTypeValues;
    }
    return row;
  });
}
