import { useEffect, useRef } from 'react';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { isEqual } from 'lodash-es';

import {
  rowCount,
  tableRow,
  type FormRecord,
} from '../../../shared/utils/record.ts';
import { useViewState } from '../../../shared/view-state.ts';
import type { CardVizWidgetProps } from '../config.ts';

/** A record saved from a row, which the card shows for that row until its table changes. */
export interface Saved {
  row: number;
  record: FormRecord;
}

/** The row a card shows, of how many, and the record saved from one, with their setters. */
export interface ShownRow {
  rows: number;
  row: number;
  setPicked: (row: number) => void;
  saved: Saved | null;
  setSaved: (saved: Saved | null) => void;
}

/**
 * The row the card shows, which its row picker moves, within the table's rows, and the record
 * saved from a row. Both outlive the widget in the dagboard's view states.
 *
 * A new table forgets what was saved from the last, and starts at its first row. Picked Row is the
 * row the card shows, sent once it draws and whenever that row changes, but not again for the row
 * it already holds, so redrawing the same table starts no run.
 */
export function useShownRow(
  table: TableType,
  outputs: CardVizWidgetProps['outputs'],
  onWidgetUpdate: CardVizWidgetProps['onWidgetUpdate']
): ShownRow {
  const rows = rowCount(table);
  const [picked, setPicked] = useViewState('row', () => 0);
  const row = Math.max(0, Math.min(picked, rows - 1));
  const [saved, setSaved] = useViewState<Saved | null>('saved', () => null);

  const lastTable = useRef(table);
  const lastPicked = useRef(outputs['Picked Row']);
  useEffect(() => {
    let showing = row;
    if (!isEqual(lastTable.current, table)) {
      lastTable.current = table;
      setSaved(null);
      setPicked(0);
      showing = 0;
    }
    const pickedRow = rows === 0 ? [] : tableRow(table, showing);
    if (isEqual(lastPicked.current, pickedRow)) return;
    lastPicked.current = pickedRow;
    onWidgetUpdate({ ...outputs, 'Picked Row': pickedRow });
  }, [table, rows, row, outputs, onWidgetUpdate, setSaved, setPicked]);

  return { rows, row, setPicked, saved, setSaved };
}
