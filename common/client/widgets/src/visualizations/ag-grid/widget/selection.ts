import type {
  AnyColumnType,
  ColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { CoordinateRange } from '../../../shared/custom/CustomTableWidget.tsx';
import type { DataframeSelectionMode } from '../../table/config.ts';
import type { TableVizWidgetProps } from '../config.ts';

/** The outputs a selection sends: its values, and its ranges as a table of coordinates */
export interface SelectionOutputs {
  'Selected Coordinates': TableType;
  'Selected Values': TableType;
}

/**
 * What the grid's selected rows send, as `selectionMode` reads them: each row is a range over the
 * whole row, the Selected Coordinates hold the ranges, and the Selected Values the table's cells
 * they cover.
 */
export function rowSelectionOutputs(
  table: TableType,
  selectionMode: TableVizWidgetProps['settings']['Selection Mode'],
  selectedIds: string[]
): SelectionOutputs {
  const rowIdToCoordinateRange = (rowId: string): CoordinateRange => {
    const rowIndex = Number(rowId);
    return {
      startRow: rowIndex,
      endRow: rowIndex,
      startCol: 0,
      endCol: table.length - 1,
    };
  };

  const coordinateRanges: CoordinateRange[] = selectedIds.map(
    rowIdToCoordinateRange
  );

  const selectedDataFrame: TableType = [];
  switch (selectionMode as DataframeSelectionMode) {
    case 'single-row':
    case 'multiple-rows': {
      const rowSet = new Set<number>();
      coordinateRanges.forEach((cr) => {
        for (let i = cr.startRow; i <= cr.endRow; i++) {
          rowSet.add(i);
        }
      });
      const rows = Array.from(rowSet).sort((a, b) => a - b);
      for (const col of table) {
        selectedDataFrame.push({
          ...col,
          values: rows.map((ri) => col.values[ri]),
        } as AnyColumnType);
      }
      break;
    }
    case 'cell':
    case 'range': {
      const rowSet = new Set<number>();
      const colSet = new Set<number>();
      for (const cr of coordinateRanges) {
        for (let r = cr.startRow; r <= cr.endRow; r++) rowSet.add(r);
        for (let c = cr.startCol; c <= cr.endCol; c++) colSet.add(c);
      }
      if (colSet.size && rowSet.size) {
        const rows = Array.from(rowSet).sort((a, b) => a - b);
        for (let ci = 0; ci < table.length; ci++) {
          const col = table[ci]!;
          if (col.isIndex || colSet.has(ci)) {
            selectedDataFrame.push({
              ...col,
              values: rows.map((r) => col.values[r]),
            } as AnyColumnType);
          }
        }
      }
      break;
    }
    case 'single-col':
    case 'multiple-cols': {
      const colSet = new Set<number>();
      for (const cr of coordinateRanges) {
        for (let c = cr.startCol; c <= cr.endCol; c++) colSet.add(c);
      }
      if (colSet.size) {
        for (let ci = 0; ci < table.length; ci++) {
          const col = table[ci]!;
          if (col.isIndex || colSet.has(ci)) selectedDataFrame.push(col);
        }
      }
      break;
    }
  }

  const coordinateTable: TableType = [
    { type: 'int', name: 'Start Row', values: [] },
    { type: 'int', name: 'Start Col', values: [] },
    { type: 'int', name: 'End Row', values: [] },
    { type: 'int', name: 'End Col', values: [] },
  ];
  for (const cr of coordinateRanges) {
    (coordinateTable[0]! as ColumnType<'int'>).values.push(cr.startRow);
    (coordinateTable[1]! as ColumnType<'int'>).values.push(cr.startCol);
    (coordinateTable[2]! as ColumnType<'int'>).values.push(cr.endRow);
    (coordinateTable[3]! as ColumnType<'int'>).values.push(cr.endCol);
  }

  return {
    'Selected Coordinates': coordinateTable,
    'Selected Values': selectedDataFrame,
  };
}
