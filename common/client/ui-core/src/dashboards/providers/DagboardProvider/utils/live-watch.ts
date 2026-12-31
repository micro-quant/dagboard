import type { DagboardRef } from '@microquant/api-core';
import { castDraft } from 'immer';
import type { NodeResultsJson } from '@microquant/contracts/shared/dag';
import { toDag } from '@microquant/model/dashboards/utils/converters/dag.converter';

import type { DagboardStore } from '../store/dagboard-store.ts';
import { nodeResultsConverter } from './computeDag.ts';
import type { LiveInputs, LiveResults } from './live-results.ts';
import { widgetFixtures } from './run-requests.ts';
import { mergeResults } from './run-results.ts';

/** The viewer's input values, by node, as the dagboard's computes give them. */
function liveInputs(store: DagboardStore): LiveInputs {
  const { nodesById, edges, widgetValuesById } = store.getState();
  return widgetFixtures(toDag(nodesById, edges), widgetValuesById);
}

/**
 * Shows a node's pushed results as a compute's results show, with no loader: the values its
 * inputs had, and its outputs. A node that the sources feed, such as an input, keeps its outputs
 * as its live values too, which its widget shows in place of the viewer's.
 */
export function applyLiveResult(
  store: DagboardStore,
  result: NodeResultsJson,
  fed: readonly number[] = []
) {
  const nodeId = result.id ?? 0;
  const { nodesById, edges } = store.getState();
  if (nodesById[nodeId] === undefined) {
    return;
  }
  const converted = nodeResultsConverter(toDag(nodesById, edges))(result);
  store.setState((state) => {
    if (fed.includes(nodeId) && converted.results.error === undefined) {
      state.liveValuesById[nodeId] = castDraft(converted.results.values);
    }
    mergeResults(state, nodeId, converted, {});
    state.resultsAt = Date.now();
    state.nodeRunAt[nodeId] = state.resultsAt;
  });
}

/**
 * Watches the saved dagboard while the signal lasts, when the edition says it's live: shows each
 * node's pushed results and the watch's state, and passes the viewer's input changes on. Resolves
 * once the watch ends, and leaves the store's `live` as the watch last said; the caller clears it.
 */
export async function watchLive(
  store: DagboardStore,
  live: LiveResults,
  dagboard: DagboardRef,
  version: string | undefined,
  signal: AbortSignal
): Promise<void> {
  const nodes = await live
    .liveNodes(dagboard, signal)
    .catch((): readonly number[] => []);
  if (nodes.length === 0 || signal.aborted) {
    return;
  }
  const watch = live.watch(
    dagboard,
    { inputs: liveInputs(store), version },
    signal
  );
  // An input the viewer changes computes the dagboard at once, as any input change does, and the
  // watch's next results compute with it too
  const unsubscribe = store.subscribe((state, before) => {
    if (state.widgetValuesById !== before.widgetValuesById) {
      watch.setInputs(liveInputs(store)).catch(() => undefined);
    }
  });
  try {
    for await (const update of watch.updates) {
      if (signal.aborted) {
        break;
      }
      if ('result' in update) {
        applyLiveResult(store, update.result, nodes);
      } else {
        store
          .getState()
          .setLive({ state: update.state, message: update.message, nodes });
      }
    }
  } catch (e) {
    if (!signal.aborted) {
      store.getState().setLive({
        state: 'stopped',
        message: e instanceof Error ? e.message : undefined,
        nodes,
      });
    }
  } finally {
    unsubscribe();
  }
}
