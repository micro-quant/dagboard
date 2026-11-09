import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import { ScrollArea } from '@mantine/core';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { TableVirtuoso } from 'react-virtuoso';

import { useChartLook } from '../chart-theme.ts';
import { useInReport } from '../report-layout.ts';
import { useWidgetTitleId } from '../widget-title.ts';
import { PrintTable } from './PrintTable.tsx';
import { useTableStyles } from './table-widget/table-styles.ts';
import type {
  CoordinateRange,
  Hover,
  SelectionType,
} from './table-widget/table-types.ts';
import { useGridKeyboard } from './table-widget/useGridKeyboard.ts';
import { useHeaderContent } from './table-widget/useHeaderContent.tsx';
import { useHeatmapColors } from './table-widget/useHeatmapColors.ts';
import { useRowContent } from './table-widget/useRowContent.tsx';
import { useSelect } from './table-widget/useSelect.ts';
import { useTableComponents } from './table-widget/useTableComponents.tsx';

export type {
  CoordinateRange,
  SelectionType,
} from './table-widget/table-types.ts';

interface TableProps {
  table: TableType;
  selectionType?: SelectionType;
  hiddenColumns?: string[];
  columnFormats?: [string, string][];
  selectedCoordinateRanges?: CoordinateRange[];
  onSelect?: (coordinateRange: CoordinateRange) => void;
  heatmapColumns?: string[];
  tableWideHeatmapScale?: boolean;
  height: CSSProperties['height'];
}

/**
 * The table widgets' table: a virtual grid that draws only the rows in view, with its columns'
 * formats and heatmaps, the selection a click or the keyboard makes, and, in a report, every row
 * for print.
 */
export default function Table({
  table,
  selectionType = 'default',
  hiddenColumns,
  columnFormats,
  selectedCoordinateRanges,
  onSelect,
  heatmapColumns = [],
  tableWideHeatmapScale,
  height,
}: TableProps) {
  const look = useChartLook();
  const inReport = useInReport();
  // Its grid is named by its widget's title, so that a screen reader says which widget's it is
  const titleId = useWidgetTitleId();
  // Its times are in the chosen time zone
  useLocaleChoice();
  const { classes, cx } = useTableStyles();
  const [hover, setHover] = useState<Hover | null>(null);

  // Rows are read from the columns by index, with no array per row: a hover renders again, and
  // walking a million rows on each one froze the page
  const rowCount = table[0]?.values.length ?? 0;

  // The columns on screen, by their index in the table
  const shownColumns = useMemo(
    () =>
      table.flatMap((col, colIdx) =>
        hiddenColumns?.includes(col.name) ? [] : [colIdx]
      ),
    [table, hiddenColumns]
  );

  const { selectColumn, selectCell } = useSelect(
    table,
    selectionType,
    onSelect,
    rowCount
  );
  const {
    activeCell,
    activeDrawn,
    activeRef,
    keepCell,
    onKeyDown,
    onViewportFocus,
    virtuosoRef,
    scrollerRef,
  } = useGridKeyboard({
    rowCount,
    shownColumns,
    selectionType,
    onSelect,
    selectColumn,
    selectCell,
  });

  // The Graph Heatmap Colors run from the low values' to the high ones', as the charts read them
  const heatmapColors = useHeatmapColors(
    table,
    heatmapColumns,
    look.colorAxis,
    tableWideHeatmapScale
  );
  const sparklineColor = look.colors[0];

  const fixedHeaderContent = useHeaderContent({
    table,
    hiddenColumns,
    selectionType,
    selectedCoordinateRanges,
    onSelect,
    rowCount,
    hover,
    setHover,
    activeCell,
    activeRef,
    keepCell,
    selectColumn,
    classes,
    cx,
  });
  const rowContent = useRowContent({
    table,
    hiddenColumns,
    columnFormats,
    selectionType,
    selectedCoordinateRanges,
    onSelect,
    rowCount,
    heatmapColors,
    sparklineColor,
    hover,
    setHover,
    activeCell,
    activeRef,
    keepCell,
    selectCell,
    classes,
    cx,
  });
  const components = useTableComponents({
    classes,
    rowCount,
    columnCount: shownColumns.length,
    multiselectable: onSelect ? selectionType !== 'cell' : undefined,
    labelledBy: titleId,
  });

  // The table scrolls in the app's ScrollArea rather than with the browser's scrollbars:
  // Virtuoso scrolls its viewport, once it is mounted
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const setViewport = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      setScroller(el);
    },
    [scrollerRef]
  );

  // A print prints every row, which the table draws only as it scrolls. The table stays
  // mounted when a print starts, so it keeps its scroll. A hover doesn't draw it again
  const printTable = useMemo(
    () =>
      inReport && (
        <PrintTable
          table={table}
          hiddenColumns={hiddenColumns}
          columnFormats={columnFormats}
          heatmapColors={heatmapColors}
          sparklineColor={sparklineColor}
        />
      ),
    [
      inReport,
      table,
      hiddenColumns,
      columnFormats,
      heatmapColors,
      sparklineColor,
    ]
  );

  return (
    <>
      <div
        className="report-screen-only"
        style={{ height }}
        onKeyDown={onKeyDown}
      >
        <ScrollArea
          h="100%"
          viewportRef={setViewport}
          // A Tab stop while the keyboard's cell is out of view, so the keyboard can reach the table
          viewportProps={{
            tabIndex: activeDrawn ? -1 : 0,
            onFocus: onViewportFocus,
          }}
        >
          {scroller && (
            <TableVirtuoso
              ref={virtuosoRef}
              components={components}
              totalCount={rowCount}
              itemContent={rowContent}
              fixedHeaderContent={fixedHeaderContent}
              customScrollParent={scroller}
            />
          )}
        </ScrollArea>
      </div>
      {printTable}
    </>
  );
}
