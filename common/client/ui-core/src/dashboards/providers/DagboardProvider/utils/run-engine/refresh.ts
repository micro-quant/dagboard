import { toDag } from '@microquant/model/dashboards/utils/converters/dag.converter';

import useLayoutStore from '../../../../../core/hooks/useLayoutStore.ts';
import { globalLock, lockOnFn } from '../lock-queue.ts';
import { covers, refreshKeyOf, type RefreshKey } from '../refresh-keys.ts';
import { refreshRoots, widgetFixtures } from '../run-requests.ts';
import { mergeResults } from '../run-results.ts';
import type { Cancellation } from './cancellation.ts';
import type { ComputeRun } from './compute-run.ts';
import type { RunEngineContext } from './engine-context.ts';
import type { Waits } from './waits.ts';

/**
 * The refreshes of a brick or of the whole dagboard, asked for by the user or by an automatic
 * refresh's tick. Each waits for its turn, and one that another waiting or running already
 * covers adds nothing.
 */
export function createRefreshes(
  { get, refreshesRunning }: RunEngineContext,
  { computeRun }: Pick<ComputeRun, 'computeRun'>,
  { watchCancels }: Pick<Cancellation, 'watchCancels'>,
  { whenRunsEnd, runsGoingOn }: Pick<Waits, 'whenRunsEnd' | 'runsGoingOn'>
) {
  // The refreshes that wait for the lock
  const refreshesQueued = new Set<RefreshKey>();
  // The automatic refreshes' ticks that wait for the dagboards' runs to end
  const ticksWaiting = new Set<RefreshKey>();

  /** Refreshes the brick `nodeId`, or the whole dagboard: see the store's `forceDagRecompute` */
  const refresh = (nodeId?: number) => {
    // A refresh waiting for its turn computes the dagboard as it is when it starts, so
    // another like it, or a brick's while a whole one waits, would compute the same again
    const key = refreshKeyOf(nodeId);
    if (covers(refreshesQueued, key)) {
      return;
    }
    refreshesQueued.add(key);
    const cancelled = watchCancels();
    lockOnFn(async () => {
      refreshesQueued.delete(key);
      if (cancelled()) {
        return;
      }
      const dag = toDag(get().nodesById, get().edges, nodeId);
      const ended = refreshesRunning.start(key);
      // Refresh and automatic refresh show no loaders, or a refresh every few seconds would flash every widget
      await computeRun({
        dag,
        outputFixtures: widgetFixtures(dag, get().widgetValuesById),
        withLoaders: false,
        outputNodes: 'visible',
        fallback: nodeId,
        subdagRoots: refreshRoots(dag, nodeId),
        applyResults: mergeResults,
      }).finally(ended);
    });
  };

  /** A tick of an automatic refresh: see the store's `refreshOnTick` */
  const refreshOnTick = (nodeId?: number) => {
    // The viewer paused the automatic refreshes: the timers go on, and their ticks do nothing
    if (get().autoRefreshPaused) {
      return;
    }
    // A tick whose refresh is already running, waiting, or covered by a whole one adds
    // nothing, so a run longer than the interval doesn't pile refreshes up behind it
    const key = refreshKeyOf(nodeId);
    if (
      covers(refreshesQueued, key) ||
      covers(refreshesRunning, key) ||
      ticksWaiting.has(key)
    ) {
      return;
    }
    if (!runsGoingOn()) {
      get().forceDagRecompute(nodeId);
      return;
    }
    // Another run goes on, such as another brick's refresh whose timer fired at the same
    // moment: the tick waits for every run to end, so that each brick's refresh comes in
    // its turn, after the input changes made meanwhile, and none is skipped every time
    ticksWaiting.add(key);
    const cancelled = watchCancels();
    void (async () => {
      while (runsGoingOn()) {
        await globalLock.whenFree();
        await whenRunsEnd();
      }
      ticksWaiting.delete(key);
      // the timers tick in view mode only, and a dagboard that closed cancelled its runs; a
      // pause meanwhile drops the tick that waited
      const editing = useLayoutStore.getState().dashboardEditMode !== undefined;
      if (!cancelled() && !editing && !get().autoRefreshPaused) {
        get().forceDagRecompute(nodeId);
      }
    })();
  };

  return { refresh, refreshOnTick };
}
