import { useState } from 'react';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { PAGE_ROWS, rowCount } from '../inspect-values.ts';

/**
 * The page of a big table that its value shows, its rows and its pages. A new table, from a new
 * run or another output of the same name, opens at its first page.
 */
export function useTablePage(table: TableType | undefined) {
  // ** local state ** //
  const [shownPage, setPage] = useState(0);
  // the table the page is of
  const [pageOf, setPageOf] = useState(table);
  if (pageOf !== table) {
    setPageOf(table);
    setPage(0);
  }

  // ** local vars ** //
  const rows = table ? rowCount(table) : 0;
  const pages = Math.max(1, Math.ceil(rows / PAGE_ROWS));
  // never past the last page
  const page = Math.min(shownPage, pages - 1);

  return { rows, pages, page, setPage };
}
