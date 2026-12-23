import type { ErrorOrNamedVariableWithValues } from "@microquant/model/dashboards/types/DashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { mergeValues } from "@microquant/model/dashboards/utils/wrapped-dashboard-utils";
import { castDraft, isDraft, original, type Draft } from "immer";

import type { ConvertedNodeResults } from "./computeDag.ts";
import type {
  DagboardRun,
  DagboardState,
  LoadingState,
} from "./dagboard-state.ts";
import type { NodeRunState } from "./runProgress.ts";

// How a run's progress and its nodes' results show in the dagboard's state

/** Applies a node's results, as they arrive. `runResults` holds the run's results so far. */
export type ApplyResults = (
  state: Draft<DagboardState>,
  nodeId: number,
  converted: ConvertedNodeResults,
  runResults: Record<number, ErrorOrNamedVariableWithValues>,
) => void;

// What the store held before the change, which mergeValues compares with the answer's values
// without drafting each of them
const undrafted = <T>(value: T): T =>
  isDraft(value) ? (original(value as Draft<T>) as T) : value;

/**
 * Whether the node's input of this value's name still has something to feed it: a wire, a fixed
 * value or a default. One that has none, as once the out-of-sync fix or Replace brick… drops the
 * wire of a slot that went, has no value now. A name the node has no input of is kept. A null
 * fixed value or default, such as a brick's default of None, feeds nothing, as toDag leaves such
 * an input out of the DAG, and the brick gets its own default.
 */
function stillFed(
  state: Draft<DagboardState>,
  nodeId: number,
): (value: NamedVariable) => boolean {
  const inputs = state.nodesById[nodeId]?.inputs ?? [];
  return ({ name }) => {
    const input = inputs.find((i) => i.name === name);
    return (
      input === undefined ||
      input.fixtureValue != undefined ||
      input.defaultValue != undefined ||
      state.edges.some(
        (e) => e.targetNodeId === nodeId && e.targetVariableName === name,
      )
    );
  };
}

/**
 * Applies a node's results, keeping the values the answer doesn't give of the inputs that are
 * still fed
 */
export const mergeResults: ApplyResults = (
  state,
  nodeId,
  { values, results },
) => {
  const oldValues = undrafted(state.valuesByNodeId[nodeId]);
  const kept = (oldValues?.values || []).filter(stillFed(state, nodeId));
  state.valuesByNodeId[nodeId] = {
    error: values.error,
    values: castDraft(mergeValues(kept, values.values)),
  };
  state.resultsByNodeId[nodeId] = {
    error: results.error,
    values: castDraft(results.values),
    logs: results.logs,
  };
};

/** Applies a node's results in place of those it had */
export const replaceResults: ApplyResults = (
  state,
  nodeId,
  { values, results },
) => {
  state.valuesByNodeId[nodeId] = castDraft(values);
  state.resultsByNodeId[nodeId] = castDraft(results);
};

/**
 * Whether a node's widget shows its loader in a run: only while the node is queued or running,
 * and then with no loader, re-loading, unless the run shows them for it.
 */
export function loadingStateOf(
  nodeState: NodeRunState,
  showsLoader: boolean,
): LoadingState {
  if (nodeState !== "queued" && nodeState !== "running") {
    return "idle";
  }
  return showsLoader ? "loading" : "re-loading";
}

/** How many of a run's nodes are done and how many failed, from their states */
export function finishedCounts(
  states: NodeRunState[],
): Pick<DagboardRun, "doneCount" | "failedCount"> {
  return {
    doneCount: states.filter((s) => s === "done").length,
    failedCount: states.filter((s) => s === "failed").length,
  };
}

/** The run with the highest seq of `runs`, or undefined when there is none */
export function latestRun(
  runs: Iterable<DagboardRun>,
): DagboardRun | undefined {
  let latest: DagboardRun | undefined;
  for (const run of runs) {
    if (latest === undefined || run.seq > latest.seq) {
      latest = run;
    }
  }
  return latest;
}
