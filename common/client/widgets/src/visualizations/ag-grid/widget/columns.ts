import { cellTimeText } from '@microquant/model/core/utils/date-utils';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { numberText } from '@microquant/ui-kit/core/utils/typed-number.ts';
import type { ColDef } from 'ag-grid-community';
import type { Color } from 'chroma-js';

import { fileText, formatNumber } from '../../../shared/utils/col-utils.ts';
import { getBwContrast } from '../../../shared/utils/colors-util.ts';
import type { TableVizWidgetProps } from '../config.ts';
import { compareNumbers } from './comparators.ts';

/** What the grid's columns are made from, besides the table */
export interface ColumnOptions {
  /** The grid's id of each of the table's columns */
  colIds: string[];
  /** The Column Formats setting, as pairs of a column's name and its format */
  columnFormats: [string, string][];
  /** The names of the columns the grid hides */
  hideColumns: TableVizWidgetProps['settings']['Hide Columns'];
  /** Each heatmap column's colour of each data row, by the column's index */
  heatmapColorsByColIdx: Record<number, (Color | undefined)[]>;
  /** The comparator a text column sorts with */
  compareTexts: (a: unknown, b: unknown) => number;
}

/**
 * The grid's column of each of the table's columns. A row holds each cell by its column's index,
 * so that two columns of the same name keep their own values, and the grid knows each column by
 * an id of its own.
 */
export function tableColumnDefs(
  table: TableType,
  {
    colIds,
    columnFormats,
    hideColumns,
    heatmapColorsByColIdx,
    compareTexts,
  }: ColumnOptions
): ColDef[] {
  return table.map((col, colIdx) => {
    const format = columnFormats.find(([name]) => name === col.name)?.[1];

    return {
      colId: colIds[colIdx],
      headerName: col.name,
      // Its column in the table, which a print reads back in the grid's order
      context: colIdx,
      hide: hideColumns.includes(col.name),
      cellStyle: (params) => {
        const colors = heatmapColorsByColIdx[colIdx];
        if (!colors) return undefined;

        // The colours are by data row, which a sort moves on the screen
        const chromaColor = colors[Number(params.data.__rowIdx)];
        // A missing element's cell is uncoloured
        if (!chromaColor) return undefined;
        const hex = chromaColor.hex();
        return {
          backgroundColor: hex,
          color: getBwContrast(chromaColor),
          textTransform: 'none',
        };
      },
      // The grid sorts on the raw number or date, and shows it formatted
      valueGetter: (params) => params.data[colIdx],
      comparator:
        col.type === 'int' || col.type === 'float'
          ? compareNumbers
          : col.type === 'str'
            ? compareTexts
            : undefined,
      valueFormatter: (params) => {
        const raw = params.value;

        // A missing element is a blank cell, which numeral would print as 0
        if (raw === null || raw === undefined) {
          return '';
        }

        if (col.type === 'bytes') {
          return fileText(raw);
        }

        if (col.type === 'date' || col.type === 'datetime') {
          return cellTimeText(raw, format, col.type);
        }

        if (format != null && (col.type === 'int' || col.type === 'float')) {
          return formatNumber(raw, format);
        }

        return typeof raw === 'number' ? numberText(raw) : String(raw);
      },
    };
  });
}
