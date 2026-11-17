import type { DAGJson } from '@microquant/contracts/shared/dag';

import useLayoutStore from '../../../../../core/hooks/useLayoutStore.ts';
import { computingDag, outputNodesOf } from '../dag-parts.ts';
import {
  computeRequestOf,
  otherNodeIds,
  widgetFixtures,
} from '../run-requests.ts';
import { mergeResults } from '../run-results.ts';
import { viewNodeIds } from '../view-nodes.ts';
import type { RunEngineContext, RunRequest } from './engine-context.ts';
import type { RunLifecycle } from './run-lifecycle.ts';

export type ComputeRun = ReturnType<typeof createComputeRun>;

/** What a run does once it's done, beyond the run itself */
export interface AfterRun {
  /** Reads the nodes the view shows and lacks, as the view may have changed while it ran */
  readViewNodes: () => void;
}

/**
 * The compute of a run's request: the request that goes to the backend, with the output nodes its
 * answer must hold, and its stream of results from the run's start to its end.
 */
export function createComputeRun(
  ctx: RunEngineContext,
  { startRun, takeStreamItem, endRun, endDone, endStopped }: RunLifecycle,
  { readViewNodes }: AfterRun
) {
  const { get, set, dagCompute, results, locked } = ctx;

  // A request's output nodes, once the backend says whether it keeps computations
  const outputNodesFor = async (
    wanted: 'visible' | number[],
    requestNodeIds: number[],
    fallback?: number
  ): Promise<number[] | undefined> => {
    const kept = await results!.kept().catch(() => false);
    if (!kept || useLayoutStore.getState().dashboardEditMode === 'graph') {
      return undefined;
    }
    return wanted === 'visible'
      ? outputNodesOf(viewNodeIds(get()), requestNodeIds, fallback)
      : wanted;
  };

  // Streams the request's results, applies each node's as it arrives, and keeps each node's
  // state. Resolves when the run ends, however it ends.
  const computeRun = async (request: RunRequest): Promise<void> => {
    // A locked dagboard's runs end at once, with nothing computed
    if (locked) {
      set((state) => {
        request.onEnd?.(state);
      });
      return;
    }
    const run = startRun(request);
    try {
      // without results on demand, the request goes out at once
      const outputNodes =
        results && request.outputNodes !== undefined
          ? await outputNodesFor(
              request.outputNodes,
              run.progress.nodeIds,
              request.fallback
            )
          : undefined;
      if (run.controller.signal.aborted) {
        endRun(run, 'cancelled');
        return;
      }
      const computeRequest = computeRequestOf({
        dag: request.dag,
        outputFixtures: request.outputFixtures,
        outputNodes,
        subdagRoots: request.subdagRoots,
        knownComputationUuid: ctx.lastComputationUuid,
      });
      for await (const item of dagCompute.computeStream(
        computeRequest,
        run.controller.signal
      )) {
        takeStreamItem(run, item);
      }
      endDone(run, outputNodes);
      if (ctx.editPending) {
        ctx.editPending = false;
        ctx.onRunAfterEdit?.();
      }
      // the view may have changed while the run went on
      readViewNodes();
    } catch (e) {
      await endStopped(run, e);
    }
  };

  // Computes `nodeIds` with the part of `dag` that computes them, the other nodes showing no
  // loader: the known computation answers the nodes it holds with the same inputs
  const computeNodes = (dag: DAGJson, nodeIds: number[]) => {
    const computing = computingDag(dag, nodeIds);
    return computeRun({
      dag: computing,
      outputFixtures: widgetFixtures(computing, get().widgetValuesById),
      withLoaders: true,
      quietNodeIds: otherNodeIds(computing, nodeIds),
      outputNodes: nodeIds,
      subdagRoots: [],
      decidesNodeIds: nodeIds,
      applyResults: mergeResults,
    });
  };

  return { computeRun, computeNodes };
}
