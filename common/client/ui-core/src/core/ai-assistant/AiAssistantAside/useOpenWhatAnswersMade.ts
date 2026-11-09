import { useCallback } from 'react';
import type { ChatOperationJson } from '@microquant/api-core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { useRefreshInstalledWidgets } from '../../../dashboards/widgets/installed/installedWidgets.tsx';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { refreshDagboards } from '../../workspace-storage/storage-changes.ts';
import {
  createdBricks,
  operationLine,
  operationToOpen,
  savedDagboards,
} from '../operations.ts';

/**
 * Opens what an answer made: the dagboard it saved, with the panel still open, else its last
 * brick, once the widgets it made, if any, are listed, so the dagboard draws them. The
 * dagboards it saved, and the Dagboards list, read again, so an open one shows what the answer
 * saved, unless it has unsaved changes. The bricks it created, and the function list, read
 * again too: the dagboard's check of its bricks reads that list as it opens, and a list read
 * before the answer would leave them out, so they'd be called bricks that no longer exist.
 * Run once, as the answer comes, though the panel was
 * closed while it was asked, or another conversation was started since: the router and the
 * query client outlive the panel.
 */
export function useOpenWhatAnswersMade() {
  const nav = useNavigate();
  const scope = useScope();
  const refreshWidgets = useRefreshInstalledWidgets();
  const queryClient = useQueryClient();
  return useCallback(
    (ops: ChatOperationJson[]) => {
      refreshDagboards(queryClient, savedDagboards(ops));
      const bricks = createdBricks(ops);
      if (bricks.length > 0) {
        // Gone rather than stale, so that the dagboard waits for the list with them
        queryClient.removeQueries({ queryKey: ['functions'] });
        for (const id of bricks) {
          void queryClient.invalidateQueries({ queryKey: ['function', id] });
        }
      }
      const op = operationToOpen(ops);
      const madeWidgets = ops.some(({ type }) => type === 'create_widget');

      const open = () => {
        if (!op) return;
        const { to } = operationLine(op, scope);
        if (to) {
          nav({ to });
        } else {
          console.warn('Cannot open what the assistant made:', op.type, op.id);
        }
      };
      if (madeWidgets) {
        refreshWidgets().then(open, open);
      } else {
        open();
      }
    },
    [nav, scope, refreshWidgets, queryClient]
  );
}
