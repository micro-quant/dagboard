import { t } from '@microquant/model/core/i18n/locale';
import type { DashboardWrapper } from '@microquant/model/dashboards/types/DashboardWrapper';
import { toDashboard } from '@microquant/model/dashboards/utils/converters/dashboard-converter/dashboard-converter';
import type { WidgetRegistry } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import type { UseMutateAsyncFunction } from '@tanstack/react-query';

import type { DagboardSave } from '../../../hooks/useDashboardSaver.ts';
import { sameTab } from '../utils/dagboard-layout.ts';
import type { DagboardState } from '../utils/dagboard-state.ts';
import type { RunEngine, StoreAccess } from './slice-deps.ts';

/** Writes a dagboard to its storage, and answers the version it stored */
export type SaveDagboard = UseMutateAsyncFunction<
  string | undefined,
  unknown,
  DagboardSave,
  unknown
>;

/**
 * The edits made since the dagboard was saved: whether they change what Save would write, how
 * many were made, whether the preview computed them and the stored version they're based on, and
 * the actions that save them, discard them or keep them over another version
 */
export type EditsSlice = Pick<
  DagboardState,
  | 'isDirty'
  | 'changeCount'
  | 'revertible'
  | 'reverting'
  | 'previewShown'
  | 'storedVersion'
  | 'resetDashboard'
  | 'previewChanges'
  | 'discardChanges'
  | 'revertChange'
  | 'rememberChange'
  | 'forgetChanges'
  | 'saveDashboard'
  | 'keepEditsOver'
>;

export interface EditsSliceDeps extends StoreAccess {
  engine: RunEngine;
  /** The dagboard as it was saved, which a discard puts back */
  wrappedDagboard: DashboardWrapper;
  widgets: WidgetRegistry;
  saveDashboard: SaveDagboard;
  /** Whether the dagboard runs nothing: see DagboardState's `locked` */
  locked: boolean;
  /** The stored version the dagboard was read at */
  storedVersion: string | undefined;
}

/** The edits' state, with no edits made yet, and the actions that save or discard them */
export function createEditsSlice({
  get,
  set,
  engine,
  wrappedDagboard,
  widgets,
  saveDashboard,
  locked,
  storedVersion,
}: EditsSliceDeps): EditsSlice {
  // The dagboard's parts before each change counted since it was saved or discarded, the last last
  let history: Partial<DagboardState>[] = [];
  const forget = (state: DagboardState) => {
    history = [];
    state.revertible = 0;
  };

  return {
    isDirty: false,
    changeCount: 0,
    revertible: 0,
    reverting: false,
    previewShown: false,
    storedVersion,
    resetDashboard: () => {
      // The tab shown goes on showing, when the dagboard as saved has it
      const before = get();
      set((state) => {
        Object.entries(wrappedDagboard).forEach(([k, v]) => {
          state[k as keyof DagboardState] = v as never;
        });
        state.activeTabId = sameTab(
          before,
          before.activeTabId,
          wrappedDagboard
        );
        state.changeCount = 0;
        state.previewShown = false;
        forget(state);
      });
    },
    previewChanges: () => {
      set((state) => {
        state.previewShown = true;
      });
      if (get().changeCount > 0) {
        engine.edited();
      }
      get().forceDagRecompute();
    },
    discardChanges: () => {
      const { previewShown } = get();
      get().resetDashboard();
      // The nodes it puts back that the edits had removed have no results, and compute them
      const restored = engine.removedNodesRestored();
      if (previewShown) {
        get().forceDagRecompute();
      } else if (restored) {
        void engine.computeNotRun();
      }
    },
    revertChange: () => {
      const before = history.at(-1);
      if (before === undefined) {
        return;
      }
      history = history.slice(0, -1);
      // The tab shown goes on showing, when the dagboard as it was has it
      const current = get();
      set((state) => {
        Object.entries(before).forEach(([k, v]) => {
          state[k as keyof DagboardState] = v as never;
        });
        state.activeTabId = sameTab(
          current,
          current.activeTabId,
          before as Pick<DagboardState, 'dashboard' | 'tabsById'>
        );
        state.revertible = history.length;
        state.reverting = true;
      });
      // A node it puts back that the change had removed has no results, and computes them
      const restored = engine.removedNodesRestored();
      if (current.previewShown) {
        get().forceDagRecompute();
      } else if (restored) {
        void engine.computeNotRun();
      }
    },
    rememberChange: (before) => {
      history = [...history, before];
      set((state) => {
        state.revertible = history.length;
      });
    },
    forgetChanges: () => {
      if (history.length > 0) {
        set(forget);
      }
    },
    saveDashboard: async (dashboardId, dashboardUpdates, options) => {
      if (locked) {
        throw new Error(
          t('A dagboard from outside saves nothing until you trust it')
        );
      }
      const dashboardState = get();
      const { org, bucket, dashboard, searchMetadata } = toDashboard(
        {
          ...dashboardState,
          dashboard: { ...dashboardState.dashboard, ...dashboardUpdates },
        },
        widgets
      );
      // What hasn't run computes first, so that what the save keeps of the results, the
      // dagboard's picture, is complete. A brick that fails doesn't stop the save.
      await engine.computeNotRun();
      // A save in place writes over the version the edits are based on only, and
      // one that makes a new dagboard replaces none there unless the user chose to
      const inPlace =
        dashboardId === dashboardState.dashboard.id &&
        org === dashboardState.dashboard.org &&
        bucket === dashboardState.dashboard.bucket;
      return saveDashboard({
        org,
        bucket,
        dashboardId,
        dashboard,
        searchMetadata,
        parentVersion: inPlace ? get().storedVersion : undefined,
        disallowOverwrite: !inPlace && !options?.replace,
      }).then(() => {
        // Saved, until the saved dagboard replaces this one
        set((state) => {
          state.changeCount = 0;
          state.previewShown = false;
          forget(state);
        });
      });
    },
    keepEditsOver: (version) => {
      set((state) => {
        state.storedVersion = version;
      });
    },
  };
}
