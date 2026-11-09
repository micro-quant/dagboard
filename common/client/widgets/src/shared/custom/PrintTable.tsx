import { t } from '@microquant/model/core/i18n/locale';
import type { CSSProperties } from 'react';
import { cellTimeText } from '@microquant/model/core/utils/date-utils';
import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import CustomSparkline from '@microquant/ui-kit/core/custom/CustomSparkline.tsx';
import type { Color } from 'chroma-js';

import { fileText, formatNumber } from '../utils/col-utils.ts';
import { numberText } from '@microquant/ui-kit/core/utils/typed-number.ts';
import { getBwContrast } from '../utils/colors-util.ts';

/** The most rows a printed table has, so that a huge table doesn't stall the report. */
export const PRINT_TABLE_MAX_ROWS = 2000;

/**
 * The class of a printed cell that holds a number, a date or a time, which the print stylesheet
 * never breaks inside, so that a number doesn't wrap into two that read as different numbers.
 */
export const PRINT_WHOLE_CELL = 'report-print-whole';

// Whether a column's cells are numbers, dates or times, which print whole
const printsWhole = (col: AnyColumnType) =>
  col.type === 'int' ||
  col.type === 'float' ||
  col.type === 'date' ||
  col.type === 'datetime';

/**
 * A cell's text as the table widgets show it: a date in the column's format, a number in its
 * format when it has one, and a missing element blank, which numeral would print as 0.
 */
export function cellText(
  col: AnyColumnType,
  value: unknown,
  format: string | undefined
): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (col.type === 'bytes') {
    return fileText(value);
  }
  if (col.type === 'date' || col.type === 'datetime') {
    return cellTimeText(value as Date, format, col.type);
  }
  if (format && (col.type === 'int' || col.type === 'float')) {
    return formatNumber(value, format);
  }
  return typeof value === 'number' ? numberText(value) : String(value);
}

/**
 * A row of a table that prints rows of its own choosing, as a drill-down table does: one of
 * the table's, by its index, or a group's, with its label, how deep it's nested, and its aggregates'
 * text by the column's name.
 */
export type PrintRow =
  | { index: number }
  | { group: string; depth: number; aggregates: Record<string, string> };

interface PrintTableProps {
  table: TableType;
  hiddenColumns?: readonly string[];
  /** Each column's format, by its name */
  columnFormats?: [string, string][];
  /** The heatmap's colour of each cell, by the column's index and then the row's */
  heatmapColors?: Record<number, (Color | undefined)[]>;
  /** The rows to print, in order, when they aren't all the table's own: a drill-down table's */
  rows?: readonly PrintRow[];
  /** The header of the first column, which holds the groups' labels, when the rows have groups */
  groupsHeader?: string;
  /**
   * The color of the sparklines, for a table that draws its "sparkline" and "sparkbar" columns' arrays
   * as the table widget does; without it, they print as text
   */
  sparklineColor?: string;
}

/**
 * The table as a report prints it: its rows, up to PRINT_TABLE_MAX_ROWS, as a plain HTML
 * table, which the browser splits across pages with its header on each. The screen never shows it:
 * the report's print stylesheet shows it in place of the widget's own table.
 */
export function PrintTable({
  table,
  hiddenColumns = [],
  columnFormats = [],
  heatmapColors = {},
  rows: printedRows,
  groupsHeader,
  sparklineColor,
}: PrintTableProps) {
  const columns = table
    .map((col, colIdx) => ({
      col,
      colIdx,
      format: columnFormats.find(([name]) => name === col.name)?.[1],
      className: printsWhole(col) ? PRINT_WHOLE_CELL : undefined,
    }))
    .filter(({ col }) => !hiddenColumns.includes(col.name));
  const rowCount = printedRows?.length ?? table[0]?.values.length ?? 0;
  const shown = Math.min(rowCount, PRINT_TABLE_MAX_ROWS);
  // Only the rows it prints, not one per row of a million-row table
  const rows: readonly PrintRow[] =
    printedRows ?? Array.from({ length: shown }, (_, index) => ({ index }));
  const grouped = groupsHeader !== undefined;

  return (
    <table className="report-print-table" style={{ display: 'none' }}>
      <thead>
        <tr>
          {grouped && <th>{groupsHeader}</th>}
          {columns.map(({ col, colIdx }) => (
            <th key={colIdx}>{col.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, shown).map((row, i) => {
          if ('group' in row) {
            return (
              <tr key={i} style={{ fontWeight: 600 }}>
                <td style={{ paddingLeft: `${4 + row.depth * 8}pt` }}>
                  {row.group}
                </td>
                {columns.map(({ col, colIdx, className }) => (
                  <td key={colIdx} className={className}>
                    {row.aggregates[col.name] ?? ''}
                  </td>
                ))}
              </tr>
            );
          }
          const rowIdx = row.index;
          return (
            <tr key={i}>
              {grouped && <td />}
              {columns.map(({ col, colIdx, format, className }) => {
                const color = heatmapColors[colIdx]?.[rowIdx];
                // The print stylesheet takes the background from the variable, since it clears backgrounds
                const style =
                  color === undefined
                    ? undefined
                    : ({
                        '--report-cell-background': color.hex(),
                        color: getBwContrast(color),
                      } as CSSProperties);
                const text = cellText(col, col.values[rowIdx], format);
                return (
                  <td key={colIdx} className={className} style={style}>
                    {sparklineColor !== undefined &&
                    (format === 'sparkline' || format === 'sparkbar') ? (
                      <CustomSparkline
                        data={text}
                        variant={format}
                        color={sparklineColor}
                      />
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          );
        })}
        {rowCount === 0 && (
          <tr>
            <td colSpan={Math.max(columns.length + (grouped ? 1 : 0), 1)}>
              {t('No records to display')}
            </td>
          </tr>
        )}
        {shown < rowCount && (
          <tr>
            <td colSpan={columns.length + (grouped ? 1 : 0)}>
              {t('{count, plural, one {# more row, which the PDF leaves out} other {# more rows, which the PDF leaves out}}', { count: rowCount - shown })}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
