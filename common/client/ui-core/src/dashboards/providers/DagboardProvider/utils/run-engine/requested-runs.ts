import type { DAGJson, DagResultsJson } from '@microquant/contracts/shared/dag';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { toDag } from '@microquant/model/dashboards/utils/converters/dag.converter';
import { castDraft } from 'immer';

import { withDescendants } from '../dag-parts.ts';
import { lockOnFn } from '../lock-queue.ts';
import { notRunNodeIds } from '../node-runs.ts';
import { snapshotResults, widgetFixtures } from '../run-requests.ts';
import { replaceResults, type ApplyResults } from '../run-results.ts';
import type { Cancellation } from './cancellation.ts';
import type { ComputeRun } from './compute-run.ts';
import type { RunEngineContext } from './engine-context.ts';
import type { NodeIdentities } from './node-identities.ts';
import type { Waits } from './waits.ts';

/**
 * The runs the store's actions ask for, apart from the refreshes: the first compute as the
 * dagboard opens, an input change's, and the compute of what hasn't run.
 */
export function createRequestedRuns(
  ctx: RunEngineContext,
  { computeRun, computeNodes }: ComputeRun,
  { watchCancels }: Pick<Cancellation, 'watchCancels'>,
  { whenRunsEnd }: Pick<Waits, 'whenRunsEnd'>,
  { currentIdentities }: Pick<NodeIdentities, 'currentIdentities'>
) {
  const { get, set, locked, ranIdentities, refreshesRunning } = ctx;
  // The last first run started: only its end marks the dagboard computed
  let lastFirstRunSeq = 0;
  // How many times each input changed, so a change that a later one replaced before its
  // turn computes nothing
  const inputChanges = new Map<number, number>();

  /**
   * Computes the nodes that haven't run, or ran as something they no longer are, with what
   * depends on them, once the runs in progress end. Never rejects.
   */
  const computeNotRun = () => {
    const cancelled = watchCancels();
    return lockOnFn(async () => {
      await whenRunsEnd();
      const { dag, identities } = currentIdentities();
      const notRun = notRunNodeIds(identities, ranIdentities);
      if (notRun.length === 0 || cancelled()) {
        return;
      }
      // A dagboard that computed before computes again what the edits changed
      if (ranIdentities.size > 0) {
        ctx.editPending = true;
      }
      await computeNodes(dag, [...withDescendants(dag, notRun)]);
    });
  };

  /**
   * Sets the input's value, which its widget shows at once, and computes what depends on it
   * once the runs before it end, applying the results with `applyResults`. A locked dagboard's
   * inputs are read-only.
   */
  const changeInput = (
    widgetId: number,
    value: NamedVariable[],
    applyResults: ApplyResults
  ) => {
    if (locked) {
      return;
    }
    const cancelled = watchCancels();
    const change = (inputChanges.get(widgetId) ?? 0) + 1;
    inputChanges.set(widgetId, change);
    set((state) => {
      state.widgetValuesById[widgetId] = castDraft(value);
    });
    // The run that computes it, or the next refresh, is a run after an edit
    ctx.editPending = true;
    lockOnFn(async () => {
      if (
        !get().dashboard.settings.refreshOnInputChange ||
        cancelled() ||
        // a later change of the input computes its latest value
        inputChanges.get(widgetId) !== change
      ) {
        return;
      }
      const dag = toDag(get().nodesById, get().edges, widgetId);
      await computeRun({
        dag,
        outputFixtures: widgetFixtures(dag, {
          ...get().widgetValuesById,
          [widgetId]: value,
        }),
        withLoaders: true,
        quietNodeIds: [widgetId],
        outputNodes: 'visible',
        fallback: widgetId,
        subdagRoots: [widgetId],
        applyResults,
      });
    });
  };

  /** Computes the dagboard as it opens: see the store's `computeFirstValues` */
  const computeFirst = (
    dag: DAGJson,
    outputFixtures: Record<string, ValueMapJson>,
    snapshot?: DagResultsJson | null
  ) => {
    const firstRunSeq = ++lastFirstRunSeq;
    const shown = Object.entries(
      snapshot ? snapshotResults(dag, snapshot) : {}
    );
    set((state) => {
      state.computeStatus = 'computing';
      shown.forEach(([nodeIdStr, converted]) => {
        replaceResults(state, parseInt(nodeIdStr), converted, {});
      });
      if (shown.length > 0) {
        state.snapshotShown = true;
      }
    });
    // The first run computes every brick, as a whole refresh does
    const ended = refreshesRunning.start('all');
    return computeRun({
      dag,
      outputFixtures,
      withLoaders: shown.length === 0,
      outputNodes: 'visible',
      applyResults: replaceResults,
      // done, failed or cancelled, so #finished-computing appears
      onEnd: (state) => {
        if (firstRunSeq === lastFirstRunSeq) {
          state.computeStatus = 'computed';
        }
      },
    }).finally(ended);
  };

  return { computeNotRun, changeInput, computeFirst };
}
