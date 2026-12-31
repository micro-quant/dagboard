import type { SearchMetadataJson } from '@microquant/api-core';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import {
  SelectionResetsProvider,
  ViewStatesProvider,
} from '@microquant/widgets/shared/view-state.ts';
import { memo, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import { useWidgetRegistry } from '../../widgets/widgetRegistry.ts';
import { DagboardContext } from './store/dagboard-context.ts';
import { useAutomaticRefresh } from './store/useAutomaticRefresh.ts';
import { useChangeCount } from './store/useChangeCount.ts';
import { useFirstCompute } from './store/useFirstCompute.ts';
import { useLiveResults } from './store/useLiveResults.ts';
import { useNewDagboardStore } from './store/useNewDagboardStore.ts';
import { useWidgetViewStates } from './store/useWidgetViewStates.ts';
import { useWrappedDagboard } from './store/useWrappedDagboard.ts';

export { createDagboardStore } from './store/dagboard-store.ts';
export {
  useDagboardContext,
  useDagboardState,
} from './store/dagboard-context.ts';
export type { DagboardRun, Inspected } from './utils/dagboard-state.ts';
export type {
  LiveResults,
  LiveState,
  LiveStatus,
  LiveUpdate,
  LiveWatch,
  LiveInputs,
} from './utils/live-results.ts';

/**
 * Gives its children the store of a dagboard, made from the dagboard as loaded, and the states
 * its widgets keep beside it. The store's slices, its context and the hooks that keep it in step
 * are in `store/`, and its run engine in `utils/run-engine.ts`.
 */
function DagboardProvider({
  org: initOrg,
  bucket: initBucket,
  dashboardId: initDashboardId,
  dashboard: initDashboard,
  children,
  searchMetadata,
  isRootDagboard,
  isSubdagboard,
  hiddenNodeIds,
  snapshot,
  locked: lockedProp,
  version,
}: {
  org: string;
  bucket: string;
  dashboardId: string;
  dashboard: DagboardJson;
  searchMetadata: SearchMetadataJson | undefined;
  isRootDagboard: boolean;
  isSubdagboard: boolean;
  hiddenNodeIds: number[];
  /** The results the first compute shows at once, which the dagboard page reads */
  snapshot?: DagResultsJson | null;
  /** Runs nothing: see DagboardState's `locked`. Default: as the dagboard it's in, or false. */
  locked?: boolean;
  /** The stored dagboard's version, which a save in place checks first. */
  version?: string;
  children: ReactNode;
}) {
  // A subdagboard of a locked dagboard is locked too
  const parent = useContext(DagboardContext);
  const locked = lockedProp ?? parent?.getState().locked ?? false;
  const widgets = useWidgetRegistry();

  const wrappedDagboard = useWrappedDagboard({
    org: initOrg,
    bucket: initBucket,
    dashboardId: initDashboardId,
    dashboard: initDashboard,
    searchMetadata,
    widgets,
  });
  const store = useNewDagboardStore({
    wrappedDagboard,
    widgets,
    dagboardKey: `${initOrg}/${initBucket}/${initDashboardId}`,
    dashboardId: initDashboardId,
    isRootDagboard,
    isSubdagboard,
    hiddenNodeIds,
    locked,
    version,
  });
  const { viewStates, selectionResets } = useWidgetViewStates(store);
  // Every change of the store renders the provider again, which counts the changes made
  const state = useStore(store, (s) => s);
  const isViewMode = useLayoutStore(
    (state) => state.dashboardEditMode === undefined
  );

  // *IMPORTANT* Keep the hooks like useEffect here to a minimum! Each of these keeps something
  // outside React in step with the dagboard, and a new one needs a comment explaining why.
  useAutomaticRefresh(
    state.dashboard.settings.automaticRefreshTimeout,
    state.refreshOnTick,
    isViewMode
  );
  useChangeCount(store, state, wrappedDagboard, widgets);
  useFirstCompute(store, initDashboard, snapshot);
  // A live dagboard's watch, which pushes its nodes' results while the view shows it
  useLiveResults(
    store,
    { org: initOrg, bucket: initBucket, id: initDashboardId },
    version,
    isViewMode
  );

  return (
    <DagboardContext.Provider value={store}>
      <ViewStatesProvider value={viewStates}>
        <SelectionResetsProvider value={selectionResets}>
          {children}
        </SelectionResetsProvider>
      </ViewStatesProvider>
    </DagboardContext.Provider>
  );
}

export default memo(DagboardProvider);
