import { forwardRef, useMemo, type HTMLAttributes } from 'react';
import { Table as MantineTable, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { TableComponents } from 'react-virtuoso';

import type { TableClasses } from './table-styles.ts';

interface TableComponentsOptions {
  classes: TableClasses;
  rowCount: number;
  /** The columns on screen */
  columnCount: number;
  /** Whether a click selects more than one cell, or undefined when the table selects nothing */
  multiselectable: boolean | undefined;
  /** The id of the widget's title, which names the grid */
  labelledBy: string | undefined;
}

/**
 * The elements the virtual table draws in, Mantine's, with the grid's roles: its name, its size,
 * whether it selects more than one cell, and each row's place in it. A table with no rows has a
 * row under its header that says so, which the grid counts, as headers alone would read as a
 * table still loading, or not read as empty at all.
 */
export function useTableComponents({
  classes,
  rowCount,
  columnCount,
  multiselectable,
  labelledBy,
}: TableComponentsOptions): TableComponents {
  return useMemo(
    () => ({
      Table: (props) => (
        <MantineTable
          {...props}
          className={classes.table}
          role="grid"
          aria-labelledby={labelledBy}
          aria-rowcount={Math.max(rowCount, 1) + 1}
          aria-colcount={columnCount}
          aria-multiselectable={multiselectable}
        />
      ),
      TableHead: forwardRef<HTMLTableSectionElement>((props, ref) => (
        <MantineTable.Thead {...props} ref={ref} className={classes.header} />
      )),
      TableRow: forwardRef<
        HTMLTableRowElement,
        HTMLAttributes<HTMLTableRowElement>
      >((props, ref) => (
        <MantineTable.Tr
          {...props}
          ref={ref}
          // Below the header, which is the grid's first row
          aria-rowindex={
            Number((props as { 'data-index'?: number })['data-index']) + 2
          }
        />
      )),
      TableBody: forwardRef<HTMLTableSectionElement>((props, ref) => (
        <MantineTable.Tbody {...props} ref={ref} />
      )),
      EmptyPlaceholder: () => (
        <MantineTable.Tbody>
          <MantineTable.Tr aria-rowindex={2}>
            <MantineTable.Td colSpan={Math.max(columnCount, 1)}>
              <Text size="sm" c="dimmed" ta="center" py="xs">
                {t('No records to display')}
              </Text>
            </MantineTable.Td>
          </MantineTable.Tr>
        </MantineTable.Tbody>
      ),
    }),
    [
      classes.header,
      classes.table,
      rowCount,
      columnCount,
      multiselectable,
      labelledBy,
    ]
  );
}
