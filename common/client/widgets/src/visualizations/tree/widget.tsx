import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useMemo, type KeyboardEvent } from 'react';
import {
  ActionIcon,
  Box,
  Group,
  Stack,
  Text,
  Tree,
  useTree,
  type TreeNodeData,
} from '@mantine/core';
import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { cellLabel } from '../../shared/utils/cell-label.ts';
import { useWidgetTitleId } from '../../shared/widget-title.ts';
import type { TreeVizWidgetProps } from './config.ts';
import classes from './widget.module.css';

export default function TreeWidget({
  inputs: { '': table },
  outputs,
  onWidgetUpdate,
}: TreeVizWidgetProps) {
  // interface TreeNodeData {
  //     label: React.ReactNode;
  //     value: string;
  //     nodeProps?: Record<string, any>;
  //     children?: TreeNodeData[];
  // }

  const { 'Selected Column': selectedCol, 'Selected Row': selectedRow } =
    outputs;
  // The same nodes until the table changes, as the tree's controller lays them out again for new
  // ones, which would draw the widget again
  const treeData = useMemo(() => convertTableToTreeData(table), [table]);
  const dataSelection =
    selectedCol !== undefined && selectedRow !== undefined
      ? `col${selectedCol}-row${selectedRow}`
      : undefined;

  useEffect(() => {
    // With nothing selected, the tree picks its first node, so that what reads its Selection has a
    // row to compute from once the table arrives. Starting with nothing picked would need what reads
    // the Selection to handle an empty one
    if (
      table.length > 0 &&
      (table[0]?.values || []).length > 0 &&
      outputs.Selection?.length === 0
    ) {
      const colIdx = 0;
      const rowIdx = 0;
      // create DF of single row
      const selectedTable: TableType = [];
      for (let i = 0; i <= colIdx; i++) {
        const col = table[i]!;
        selectedTable.push({
          name: col.name,
          type: col.type,
          isIndex: col.isIndex,
          values: [col.values[rowIdx]!],
        } as AnyColumnType);
      }
      onWidgetUpdate({
        Selection: selectedTable,
        'Selected Column': colIdx,
        'Selected Row': rowIdx,
      });
    }
  }, [table, onWidgetUpdate, outputs]);

  // The tree's selection is the outputs', so that its picked node has aria-selected
  const tree = useTree({ selectedState: dataSelection ? [dataSelection] : [] });

  // A node's value is its column and its first row, col#-row#: it sends the rows' cells up to
  // its column, of its first row
  const selectNode = (dataValue: string) => {
    const match = dataValue.match(/col(\d+)-row(\d+)/);
    if (!match) {
      console.warn(
        `Expected data-value to be of the form col#-row# but got ${dataValue}`
      );
      return;
    }
    const colIdx = parseInt(match[1]!);
    const rowIdx = parseInt(match[2]!);
    // Picking the node already picked picks it again, rather than clearing the selection, which
    // would only have the tree pick its first node again

    // create DF of single row
    const selectedTable: TableType = [];
    for (let i = 0; i <= colIdx; i++) {
      const col = table[i]!;
      selectedTable.push({
        name: col.name,
        type: col.type,
        isIndex: col.isIndex,
        values: [col.values[rowIdx]!],
      } as AnyColumnType);
    }
    onWidgetUpdate({
      Selection: selectedTable,
      'Selected Column': colIdx,
      'Selected Row': rowIdx,
    });
  };

  // Enter picks the focused node, as a click on its name does; the arrows move between the nodes
  // and open and close them, and Space opens and closes one
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'Enter') return;
    const node = (event.target as HTMLElement).closest('[role=treeitem]');
    const dataValue = node?.getAttribute('data-value');
    if (!dataValue) return;
    event.preventDefault();
    selectNode(dataValue);
  };

  // A tree needs a name: the widget's title, so that a screen reader says which widget's it is
  const titleId = useWidgetTitleId();

  // A table with no rows has no node: the card says so, as the tables do, rather than drawing an
  // empty tree that looks like a widget that failed to draw and that a screen reader can't focus
  if (treeData.length === 0) {
    return (
      <Stack h="100%" align="center" justify="center">
        <Text c="dimmed" size="sm">
          {t('No records to display')}
        </Text>
      </Stack>
    );
  }

  return (
    <Tree
      aria-labelledby={titleId}
      data={treeData}
      tree={tree}
      classNames={classes}
      onKeyDown={onKeyDown}
      // The card cuts off what overflows it, so the tree scrolls in it once its nodes are taller
      h="100%"
      style={{ overflow: 'auto' }}
      renderNode={({
        node,
        expanded,
        hasChildren,
        selected,
        elementProps: { onClick, 'data-value': dataValue, ...elementProps },
      }) => {
        return (
          <Group
            gap={5}
            {...elementProps}
            data-selected={selected || undefined}
          >
            <Box className={classes['icon']}>
              {hasChildren && (
                // Out of the Tab order: the arrows open and close the focused node
                <ActionIcon
                  onClick={onClick}
                  tabIndex={-1}
                  aria-label={t('Expand or collapse')}
                >
                  <CustomIconWrapper
                    icon={
                      expanded ? 'tabler:chevron-down' : 'tabler:chevron-right'
                    }
                    size="sm"
                  />
                </ActionIcon>
              )}
            </Box>
            <Box
              className={classes['label-text']}
              onClick={() => selectNode(dataValue)}
            >
              {node.label}
            </Box>
          </Group>
        );
      }}
    />
  );
}

/** A node's label, as the tables show the same cell. */
export const nodeLabel = cellLabel;

// Two rows are one group when their values are equal, dates at the same time included
const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : a === b;

export function convertTableToTreeData(
  table: TableType,
  colIdx = 0,
  startRowIdx = 0,
  stopRowIdx: number | undefined = undefined
): TreeNodeData[] {
  if (colIdx >= table.length) {
    return [];
  }
  const data: TreeNodeData[] = [];
  const col = table[colIdx];
  const colValues = col?.values || [];
  let lastValueIdx = startRowIdx;
  if (colValues.length === 0) {
    return [];
  }

  for (let i = startRowIdx + 1; i < (stopRowIdx ?? colValues.length); i++) {
    if (sameValue(colValues[i], colValues[lastValueIdx])) {
      continue;
    }
    // new grouping, add prior grouping
    const pastValue = nodeLabel(col, colValues[lastValueIdx]);
    const node: TreeNodeData = {
      label: pastValue,
      value: `col${colIdx}-row${lastValueIdx}`,
    };
    if (colIdx < table.length - 1) {
      node.children = convertTableToTreeData(
        table,
        colIdx + 1,
        lastValueIdx,
        i
      );
    }
    data.push(node);
    lastValueIdx = i;
  }
  // add last grouping
  const pastValue = nodeLabel(col, colValues[lastValueIdx]);
  const node: TreeNodeData = {
    label: pastValue,
    value: `col${colIdx}-row${lastValueIdx}`,
  };
  if (colIdx < table.length - 1) {
    node.children = convertTableToTreeData(
      table,
      colIdx + 1,
      lastValueIdx,
      stopRowIdx ?? colValues.length
    );
  }
  data.push(node);

  return data;
}
