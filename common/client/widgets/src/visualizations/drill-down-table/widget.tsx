import { useMemo } from 'react';
import { useMrtLocalization } from '@microquant/ui-kit/core/i18n/useMrtLocalization.ts';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { MantineReactTable } from 'mantine-react-table-open';

import { PrintTable } from '../../shared/custom/PrintTable.tsx';
import { useInReport } from '../../shared/report-layout.ts';
import { useTableSurface } from '../../shared/table-surface.ts';
import { useTableSelectionReset } from '../../shared/utils/table-selection.ts';
import { useWidgetTitleId } from '../../shared/widget-title.ts';
import type { TableVizWidgetProps } from './config.ts';
import { printRows } from './print-rows.ts';
import { selectableRowProps } from './row-props.ts';
import { drawnGroupingOf, useTableRows } from './rows.ts';
import { clearedSelection } from './selection.ts';
import { useStyles } from './styles.ts';
import { useColumns, useDivergingColors } from './useColumns.tsx';
import { useDrillDownTable } from './useDrillDownTable.tsx';
import { useExpandedGroups } from './useExpandedGroups.ts';
import { useTableSettings } from './useTableSettings.ts';

export { groupExtent } from './aggregates.ts';

/**
 * A table that groups its rows by the Group By columns, with each group's aggregates in its row,
 * and selects a row or a group with a click. A report prints the groups and the rows the viewer
 * expanded.
 */
export default function TableWidget({
  inputs: { '': unfilteredTable },
  outputs,
  settings,
  onWidgetUpdate,
}: TableVizWidgetProps) {
  const {
    'Group By': grouping,
    'Expanded Groups': expandedGroups,
    'Diverging Color Scale': divergingColorScale,
    'Selection Mode': selectionMode,
  } = settings;
  // Its times are in the chosen time zone
  const { timeZone } = useLocaleChoice();
  // The table's own text in the chosen language
  const localization = useMrtLocalization();
  const { table, columnAggregation, columnFormats } = useTableSettings(
    unfilteredTable,
    settings
  );
  const styles = useStyles();
  const surface = useTableSurface();
  const divergingColors = useDivergingColors();
  const inReport = useInReport();
  // Named by its widget's title, so that a screen reader says which widget's table it is
  const titleId = useWidgetTitleId();

  // The dagboard can clear the selection, and its highlight with it, as a brick that can't use it
  // offers, as a click on the selected row does
  useTableSelectionReset(() => onWidgetUpdate?.(clearedSelection(outputs)));
  const { expanded, onExpandedChange } = useExpandedGroups(expandedGroups);

  const { colIds, data } = useTableRows(table);
  const columns = useColumns(table, colIds, timeZone, {
    columnAggregation,
    columnFormats,
    divergingColorScale,
    divergingColors,
  });
  const drawnGrouping = useMemo(
    () => drawnGroupingOf(columns, grouping),
    [columns, grouping]
  );

  const mrt = useDrillDownTable({
    columns,
    data,
    localization,
    rowProps: selectableRowProps({
      unfilteredTable,
      outputs,
      selectionMode,
      drawnGrouping,
      onWidgetUpdate,
      styles,
    }),
    table,
    columnFormats,
    grouping: drawnGrouping,
    expanded,
    onExpandedChange,
    surface,
    labelledBy: titleId,
  });

  if (!inReport) {
    return <MantineReactTable table={mrt} />;
  }
  // A report prints the groups and the rows the viewer expanded, all of them, which the table draws
  // only as it scrolls
  return (
    <>
      <div className="report-screen-only" style={{ height: '100%' }}>
        <MantineReactTable table={mrt} />
      </div>
      <PrintTable
        table={table}
        hiddenColumns={drawnGrouping}
        columnFormats={Object.entries(columnFormats)}
        rows={printRows(mrt, table, columnFormats, columnAggregation)}
        groupsHeader={
          drawnGrouping.length > 0 ? drawnGrouping.join(', ') : undefined
        }
      />
    </>
  );
}
