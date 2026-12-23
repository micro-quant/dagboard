import { createCancellation } from "./run-engine/cancellation.ts";
import { createComputeRun } from "./run-engine/compute-run.ts";
import {
  createRunEngineContext,
  type RunEngineDeps,
} from "./run-engine/engine-context.ts";
import { createNodeIdentities } from "./run-engine/node-identities.ts";
import { createRefreshes } from "./run-engine/refresh.ts";
import { createRequestedRuns } from "./run-engine/requested-runs.ts";
import { createResultsOnDemand } from "./run-engine/results-on-demand.ts";
import { createRunLifecycle } from "./run-engine/run-lifecycle.ts";
import { createRunStates } from "./run-engine/run-states.ts";
import { createWaits } from "./run-engine/waits.ts";

/**
 * The run engine of one dagboard. It computes the dagboard's DAG, or the part of it that a change
 * or a refresh needs, one run at a time with the app's other dagboards, and streams each node's
 * results and run state into the store as they arrive. It keeps what each node's results came
 * from, so that what hasn't run computes before a save and, with results on demand, reads the
 * nodes a compute left out of its answer once the view shows them.
 *
 * Its parts are in `run-engine/`, each made from the state they share and the parts it uses:
 * - `engine-context.ts`: the requests, the runs and the state the parts share;
 * - `cancellation.ts`: the cancel of the runs, and the checks of whether one came;
 * - `waits.ts`: the waits for the runs' end, the lock and an idle dagboard;
 * - `node-identities.ts`: what each node's results came from;
 * - `run-states.ts`: the run and the nodes' states the dagboard shows;
 * - `run-lifecycle.ts`: a run's start, its stream's results and its end;
 * - `compute-run.ts`: the request a run sends, and the run from its start to its end;
 * - `results-on-demand.ts`: the reads of the nodes a compute left out;
 * - `requested-runs.ts`: the first compute, an input change's and the compute of what hasn't run;
 * - `refresh.ts`: the refreshes, and an automatic refresh's ticks.
 */
export function createRunEngine(deps: RunEngineDeps) {
  const ctx = createRunEngineContext(deps);
  const cancellation = createCancellation(ctx);
  const waits = createWaits(ctx);
  const identities = createNodeIdentities(ctx);
  const lifecycle = createRunLifecycle(ctx, identities, createRunStates(ctx));
  const computing = createComputeRun(ctx, lifecycle, {
    // the results on demand, made next, read the nodes the view lacks after each run
    readViewNodes: () => onDemand.readViewNodes(),
  });
  const onDemand = createResultsOnDemand(ctx, computing, cancellation);
  const requested = createRequestedRuns(
    ctx,
    computing,
    cancellation,
    waits,
    identities,
  );
  const refreshes = createRefreshes(ctx, computing, cancellation, waits);

  return {
    changeInput: requested.changeInput,
    refresh: refreshes.refresh,
    refreshOnTick: refreshes.refreshOnTick,
    computeFirst: requested.computeFirst,
    computeNotRun: requested.computeNotRun,
    cancel: cancellation.cancel,
    readNodes: onDemand.readNodes,
    whenIdle: waits.whenIdle,
    forgetRuns: identities.forgetRuns,
    removedNodesRestored: identities.removedNodesRestored,
    /** Says the user edited the bricks, so the next run that ends computed them again after an edit */
    edited: () => {
      ctx.editPending = true;
    },
  };
}
