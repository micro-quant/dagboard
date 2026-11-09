import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeStringMap } from '@microquant/model/core/custom/ScalarMapInput/utils/normalize';
import {
  cleanScalarMap,
  parseAndValidateScalarMap,
} from '@microquant/model/core/custom/ScalarMapInput/utils/parse';
import { formatLocale } from '@microquant/model/core/i18n/locale';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import {
  AllCommunityModule,
  ModuleRegistry,
  type ColDef,
  type FirstDataRenderedEvent,
  type GetRowIdParams,
  type GridApi,
  type GridReadyEvent,
  type RowSelectionOptions,
  type StateUpdatedEvent,
} from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';

import { useChartLook } from '../../shared/chart-theme.ts';
import { PrintTable } from '../../shared/custom/PrintTable.tsx';
import useAgGridTheme from '../../shared/hooks/useAgGridTheme.ts';
import { useInReport } from '../../shared/report-layout.ts';
import { useWidgetTitleId } from '../../shared/widget-title.ts';
import { columnIds } from '../../shared/utils/col-utils.ts';
import {
  computeHeatmapColorsByIndex,
  parseHeatmapSpecs,
  resolveHeatmapSpecs,
} from '../../shared/utils/heatmap-utils.ts';
import {
  emptyTableSelection,
  useSelectionFollowsTable,
  useTableSelectionReset,
} from '../../shared/utils/table-selection.ts';
import type { TableVizWidgetProps } from './config.ts';
import { tableColumnDefs } from './widget/columns.ts';
import { textComparator } from './widget/comparators.ts';
import { gridOrder, printedInOrder } from './widget/print-order.ts';
import {
  rowSelectionOptions,
  selectedRowIds,
  tableRows,
} from './widget/rows.ts';
import { rowSelectionOutputs } from './widget/selection.ts';

export { compareNumbers, textComparator } from './widget/comparators.ts';

ModuleRegistry.registerModules([AllCommunityModule]);

export default function AgGridWidget({
  inputs: { '': table },
  outputs,
  settings: {
    'Column Formats': serializedColumnFormats,
    'Selection Mode': selectionMode,
    'Hide Columns': hideColumns,
    'Heatmap Columns': heatmapColumns,
    'Table-Wide Heatmap Scale': tableWideHeatmapScale,
  },
  onWidgetUpdate,
}: TableVizWidgetProps) {
  const agGridTheme = useAgGridTheme();
  const inReport = useInReport();
  const look = useChartLook();
  // Its times are in the chosen time zone
  const localeChoice = useLocaleChoice();
  const { timeZone } = localeChoice;
  // Its text columns sort in the chosen format locale's order
  const compareTexts = useMemo(
    () => textComparator(formatLocale(localeChoice)),
    [localeChoice]
  );
  const columnFormats = cleanScalarMap(
    parseAndValidateScalarMap(normalizeStringMap(serializedColumnFormats))
  ) as [string, string][];
  const selectionModeRef = useRef(selectionMode);

  const specs = useMemo(
    () => parseHeatmapSpecs(heatmapColumns, table),
    [heatmapColumns, table]
  );
  const idxSpecs = useMemo(
    () => resolveHeatmapSpecs(specs, table),
    [specs, table]
  );

  // The Graph Heatmap Colors run from the low values' to the high ones', as the charts read them
  const lowMidHigh = look.colorAxis;

  const heatmapColorsByColIdx = useMemo(
    () =>
      computeHeatmapColorsByIndex(
        idxSpecs,
        table,
        lowMidHigh,
        !!tableWideHeatmapScale
      ),
    [idxSpecs, table, lowMidHigh, tableWideHeatmapScale]
  );

  // The grid knows each column by an id of its own
  const colIds = useMemo(() => columnIds(table), [table]);
  const columnDefs: ColDef[] = useMemo(
    () =>
      tableColumnDefs(table, {
        colIds,
        columnFormats,
        hideColumns,
        heatmapColorsByColIdx,
        compareTexts,
      }),
    // The cells' times read the chosen time zone, so a change of it makes the columns again
    [
      table,
      colIds,
      heatmapColorsByColIdx,
      hideColumns,
      columnFormats,
      timeZone,
      compareTexts,
    ]
  );
  const rowData = useMemo(() => tableRows(table), [table]);

  const rowSelection: RowSelectionOptions = useMemo(
    () => rowSelectionOptions(selectionMode),
    [selectionMode]
  );

  const getRowId = useCallback((params: GetRowIdParams) => {
    return params.data.__rowIdx;
  }, []);

  const initialIds = useMemo(() => selectedRowIds(outputs), [outputs]);

  const onFirstDataRendered = useCallback(
    (e: FirstDataRenderedEvent) => {
      initialIds.forEach((id) => {
        const node = e.api.getRowNode(id);
        if (node) {
          node.setSelected(true, false);
        }
      });
    },
    [initialIds]
  );

  useEffect(() => {
    if (selectionModeRef.current !== selectionMode) {
      selectionModeRef.current = selectionMode;
      // clear selection when selection mode changes
      onWidgetUpdate?.({
        ...outputs,
        ...emptyTableSelection(table),
      });
    }
  }, [selectionMode, onWidgetUpdate, table, outputs]);

  const handleStateUpdated = useCallback(
    (event: StateUpdatedEvent) => {
      if (!event.sources.includes('rowSelection')) {
        return;
      }

      // The grid gives no row selection once its last row is deselected
      const selectedIds = event.state.rowSelection ?? [];

      if (!Array.isArray(selectedIds)) {
        return;
      }

      onWidgetUpdate?.({
        ...outputs,
        ...rowSelectionOutputs(table, selectionMode, selectedIds),
      });
    },
    [table, selectionMode, onWidgetUpdate, outputs]
  );

  // The grid's sort, filter and column order, which a print follows. While the widget is drawn
  // for print, each change to them draws the printed table again
  const gridApi = useRef<GridApi | null>(null);
  const [orderChanges, setOrderChanges] = useState(0);
  const inReportRef = useRef(inReport);
  inReportRef.current = inReport;
  const [gridReady, setGridReady] = useState(false);
  const onGridReady = useCallback((e: GridReadyEvent) => {
    gridApi.current = e.api;
    setGridReady(true);
    if (inReportRef.current) setOrderChanges((n) => n + 1);
  }, []);
  // The grid is named by its widget's title, so that a screen reader says which widget's it is.
  // AG Grid takes no name for it, so its element gets one once the grid has drawn it
  const titleId = useWidgetTitleId();
  const screenRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = screenRef.current?.querySelector(
      '[role="grid"], [role="treegrid"]'
    );
    if (!element) return;
    if (titleId) element.setAttribute('aria-labelledby', titleId);
    else element.removeAttribute('aria-labelledby');
  }, [titleId, gridReady]);
  const onOrderChanged = useCallback(() => {
    if (inReportRef.current) setOrderChanges((n) => n + 1);
  }, []);
  // The dagboard can clear the selection, as a brick that can't use it offers: the grid deselects
  // its rows, which sends the empty selection
  useTableSelectionReset(() => gridApi.current?.deselectAll());
  // New data keeps the rows selected, and sends their new values
  useSelectionFollowsTable(table, selectionMode, outputs, onWidgetUpdate);
  const printed = useMemo(() => {
    const api = gridApi.current;
    return inReport && api && !api.isDestroyed()
      ? printedInOrder(table, heatmapColorsByColIdx, gridOrder(api))
      : undefined;
    // orderChanges stands for the grid's order, which the api reads
  }, [inReport, table, heatmapColorsByColIdx, orderChanges]);

  const grid = (
    <AgGridReact
      getRowId={getRowId}
      onGridReady={onGridReady}
      onModelUpdated={onOrderChanged}
      onDisplayedColumnsChanged={onOrderChanged}
      rowData={rowData}
      columnDefs={columnDefs}
      theme={agGridTheme}
      rowSelection={rowSelection}
      onStateUpdated={handleStateUpdated}
      onFirstDataRendered={onFirstDataRendered}
    />
  );
  // A print prints every row, which the grid draws only as it scrolls. The grid stays
  // mounted when a print starts, so it keeps its state
  return (
    <>
      <div
        ref={screenRef}
        className="report-screen-only"
        style={{ height: '100%' }}
      >
        {grid}
      </div>
      {inReport &&
        (printed ? (
          <PrintTable
            table={printed.table}
            rows={printed.rows}
            columnFormats={columnFormats}
            heatmapColors={printed.heatmapColors}
          />
        ) : (
          <PrintTable
            table={table}
            hiddenColumns={hideColumns}
            columnFormats={columnFormats}
            heatmapColors={heatmapColorsByColIdx}
          />
        ))}
    </>
  );
}
