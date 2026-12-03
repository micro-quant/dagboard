import type { DashboardWrapper } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { WidgetRegistry } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '../../../../core/layouts/main-layout/ShellSlots.tsx';
import useDashboardSaver from '../../../hooks/useDashboardSaver.ts';
import { sameTab } from '../utils/dagboard-layout.ts';
import { countRunAfterEdit } from '../utils/edit-runs.ts';
import { createDagboardStore, type DagboardStore } from './dagboard-store.ts';

/**
 * The store of the dagboard the provider shows, made anew whenever what it's made from changes. A
 * new store of the same dagboard, as after a save or a change made elsewhere, goes on showing the
 * tab the last one showed. A new dagboard's first save gives it its id, and it's still the same
 * dagboard.
 */
export function useNewDagboardStore({
  wrappedDagboard,
  widgets,
  dagboardKey,
  dashboardId,
  isRootDagboard,
  isSubdagboard,
  hiddenNodeIds,
  locked,
  version,
}: {
  wrappedDagboard: DashboardWrapper;
  widgets: WidgetRegistry;
  /** The dagboard's org, bucket and id, which tell whether a new store is of the same dagboard */
  dagboardKey: string;
  dashboardId: string;
  isRootDagboard: boolean;
  isSubdagboard: boolean;
  hiddenNodeIds: number[];
  locked: boolean;
  version: string | undefined;
}): DagboardStore {
  const navigate = useNavigate();
  const { dagCompute } = useBackend();
  const { dagboardResults, track } = useShellSlotsIfAny();
  const { mutateAsync: saveDashboard } = useDashboardSaver();
  // The dagboard the page showed last, and its store
  const shownBefore = useRef<{ key: string; id: string; store: DagboardStore }>(
    undefined
  );
  const store = useMemo(() => {
    const before = shownBefore.current;
    const sameDagboard =
      before !== undefined &&
      (before.key === dagboardKey || before.id === NEW_PAGE_ID);
    const beforeState = sameDagboard ? before.store.getState() : undefined;
    return createDagboardStore(
      wrappedDagboard,
      widgets,
      saveDashboard,
      isRootDagboard,
      isSubdagboard,
      hiddenNodeIds,
      navigate,
      dagCompute,
      dagboardResults,
      locked,
      version,
      beforeState &&
        sameTab(beforeState, beforeState.activeTabId, wrappedDagboard),
      () => countRunAfterEdit(dagboardKey, track)
    );
  }, [
    dagboardKey,
    wrappedDagboard,
    widgets,
    isRootDagboard,
    saveDashboard,
    isSubdagboard,
    hiddenNodeIds,
    navigate,
    dagCompute,
    dagboardResults,
    locked,
    version,
    track,
  ]);
  shownBefore.current = { key: dagboardKey, id: dashboardId, store };
  return store;
}
