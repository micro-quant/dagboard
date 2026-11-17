import type { DagCompute } from '@microquant/api-core';
import type { DAGJson } from '@microquant/contracts/shared/dag';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import type { ErrorOrNamedVariableWithValues } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { Draft } from 'immer';
import type { StoreApi } from 'zustand';

import type { nodeResultsConverter } from '../computeDag.ts';
import type { DagboardResults, LackingResults } from '../dagboard-results.ts';
import type { DagboardRun, DagboardState } from '../dagboard-state.ts';
import { RunningRefreshes } from '../refresh-keys.ts';
import type { ApplyResults } from '../run-results.ts';
import type { RunProgress } from '../runProgress.ts';

/** A run of the dagboard's DAG, or of part of it, as the engine is asked for it */
export interface RunRequest {
  dag: DAGJson;
  outputFixtures: Record<string, ValueMapJson>;
  /** Whether widgets show their loader while their node is queued or running */
  withLoaders: boolean;
  /** Nodes that never show a loader, such as the input that changed */
  quietNodeIds?: number[];
  /**
   * The nodes the answer must hold, when the backend keeps computations to read the others from:
   * these, or 'visible', the visible ones the request has, or else `fallback`. Undefined,
   * and in the graph editor, every node.
   */
  outputNodes?: 'visible' | number[];
  fallback?: number;
  /**
   * The nodes that must run again, the rest of the request taking the results the dagboard's last
   * computation has for them. Undefined, the request names no computation.
   */
  subdagRoots?: number[];
  /**
   * The nodes whose results the answer decides, by default the roots and their descendants or
   * else every node. The others keep the results they have.
   */
  decidesNodeIds?: number[];
  applyResults: ApplyResults;
  onEnd?: (state: Draft<DagboardState>) => void;
}

/** A run that started, with what the engine keeps of it while it goes on */
export interface StartedRun {
  request: RunRequest;
  /** What the dagboard shows of the run, which keeps changing until it ends */
  record: DagboardRun;
  controller: AbortController;
  progress: RunProgress;
  convert: ReturnType<typeof nodeResultsConverter>;
  /** What each node of the dagboard was computed from as the run started */
  identities: Map<number, string>;
  /** The request's nodes that never show a loader */
  quiet: Set<number>;
  /** The run's results so far, by node id */
  results: Record<number, ErrorOrNamedVariableWithValues>;
  /** Whether the run is the last that started on the node, the only one that changes it */
  owns: (nodeId: number) => boolean;
}

/** What the run engine works on: its dagboard's store, and the backend that computes */
export interface RunEngineDeps {
  get: () => DagboardState;
  set: (recipe: (state: Draft<DagboardState>) => void) => void;
  store: Pick<StoreApi<DagboardState>, 'subscribe'>;
  dagCompute: DagCompute;
  /** Results on demand, for an edition whose backend keeps the computations it runs */
  results?: DagboardResults;
  /** Whether the dagboard runs nothing: see DagboardState's `locked` */
  locked: boolean;
  /**
   * Called when a run ends that computed the dagboard again after the user changed an input or
   * edited its bricks, such as for the edition's analytics
   */
  onRunAfterEdit?: () => void;
}

/**
 * What the parts of the run engine share: its dependencies, and the state that outlives any one
 * run. Each part keeps the rest of its state to itself.
 */
export interface RunEngineContext extends RunEngineDeps {
  // ** The runs ** //
  /** The dagboard's runs in progress, by their seq */
  runsInProgress: Map<number, StartedRun>;
  /** The run that last started on each node, the only one that changes the node's values and state */
  runSeqByNodeId: Map<number, number>;
  /** The computation of the dagboard's last answer, which its next sub-DAG compute names */
  lastComputationUuid: string | undefined;

  // ** What the nodes' results came from ** //
  /**
   * What each node's last results came from, which a save computes again when the node is
   * no longer that
   */
  ranIdentities: Map<number, string>;
  /** The nodes the edits removed, which Discard puts back without their results */
  removedNodeIds: Set<number>;

  // ** Results on demand ** //
  /** The nodes the dagboard lacks results for, with results on demand */
  lacking: LackingResults | undefined;

  // ** What waits for its turn ** //
  /** The refreshes running, and 'all' while the first run computes every brick */
  refreshesRunning: RunningRefreshes;

  // ** The user's edits ** //
  /**
   * Whether the user changed an input or edited the bricks since the dagboard last computed, so
   * the next run that ends computed it again after an edit
   */
  editPending: boolean;
}

/** The shared state of a new run engine, before any run */
export function createRunEngineContext(deps: RunEngineDeps): RunEngineContext {
  return {
    ...deps,
    runsInProgress: new Map(),
    runSeqByNodeId: new Map(),
    lastComputationUuid: undefined,
    ranIdentities: new Map(),
    removedNodeIds: new Set(),
    lacking: deps.results?.lacking(),
    refreshesRunning: new RunningRefreshes(),
    editPending: false,
  };
}
