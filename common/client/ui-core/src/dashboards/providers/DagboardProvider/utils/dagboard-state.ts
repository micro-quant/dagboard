import type { DAGJson, DagResultsJson } from '@microquant/contracts/shared/dag';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import type {
  Dashboard,
  DashboardSettings,
  DashboardWrapper,
  Edge,
  ErrorOrNamedVariableWithValues,
  FunctionNode,
  InputWidgetLocation,
  NodeType,
  OutputPanel,
  Tab,
  VizWidgetNode,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type {
  Replaced,
  SlotMapping,
} from '@microquant/model/dashboards/utils/slot-mapping';

import type { WidgetPlacement } from '../../../edit-mode/placement.ts';
import type { LiveStatus } from './live-results.ts';
import type { NodeRunState, RunOutcome } from './runProgress.ts';

// What a dagboard's store holds: the dagboard as edited, its nodes' values, results and runs, and
// the actions that change them

/** Whether a widget shows its loader: while its node runs, or with no loader while it refreshes */
export type LoadingState = 'loading' | 're-loading' | 'idle';

/** A run of the dagboard's DAG, or of part of it */
export interface DagboardRun {
  /** Counts the dagboard's runs */
  seq: number;
  /** The id the stream sends first */
  computationUuid?: string;
  /** The brick of each function node in the run's request */
  functionIds: Record<number, string>;
  /** How many nodes the request has, and how many of them are done and failed */
  nodeCount: number;
  doneCount: number;
  failedCount: number;
  /** The nodes that got results of their own in this run, in the order they came */
  resultNodeIds: number[];
  startedAt: number;
  endedAt?: number;
  /** Set when the run ends */
  outcome?: RunOutcome;
  /** Why the backend failed the call, when it did */
  errorMessage?: string;
}

/**
 * What the side panel shows: a node's run details, or a wire's, between two nodes, whose
 * edges each carry a value from one of the source's outputs. `edge` picks the edge first shown.
 */
export type Inspected =
  | { nodeId: number }
  | {
      sourceNodeId: number;
      targetNodeId: number;
      edge?: { sourceVariableName: string; targetVariableName: string };
    };

export type DagboardState = DashboardWrapper & {
  valuesByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  resultsByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  activeTabId: string;
  /** Derived from nodeRunStates, for the widgets' loaders */
  nodeLoadingStates: Record<number, LoadingState>;
  /** Each node's state in the last run that included it */
  nodeRunStates: Record<number, NodeRunState>;
  /**
   * How long each node took to get its results, from the start of the run that last gave them,
   * which may be an earlier run than `run`
   */
  nodeRunMs: Record<number, number>;
  /** When each node last got its results from a run, in ms since the epoch */
  nodeRunAt: Record<number, number>;
  /** The latest run in progress, or else the run that ended last */
  run: DagboardRun | null;
  /** The box or the wire of the graph whose run details the side panel shows */
  inspected: Inspected | null;
  /** Whether the view shows every tab at once, as a report does */
  showsEveryTab: boolean;
  /**
   * Whether the side panel offers to delete the wire it shows: while the graph editor shows,
   * unlocked
   */
  wiresEditable: boolean;
  /**
   * Whether the viewer paused the automatic refreshes, the dagboard's and its bricks', so that
   * their ticks refresh nothing until resumed. It's the view's, not saved with the dagboard.
   */
  autoRefreshPaused: boolean;
  /**
   * What the watch of a live dagboard is doing, while the view watches one: see the shell's
   * `liveResults`. Null while no watch goes on. It's the view's, not saved with the dagboard.
   */
  live: LiveStatus | null;
  /**
   * The latest values the watch pushed for each node its sources feed, such as an input's, by
   * node id: an input fed live shows them in place of the viewer's while the dagboard is live.
   * Empty while no watch goes on.
   */
  liveValuesById: Record<number, NamedVariable[]>;
  isDirty: boolean;
  /**
   * The changes made in edit mode since the dagboard was saved or discarded, counted once
   * for each render they come in, which is 0 once the dagboard is as it was saved again. Its
   * "Unsaved changes" stay in view once edit mode ends, and Discard asks first when there are more
   * than one.
   */
  changeCount: number;
  /**
   * How many of the changes counted since the dagboard was saved or discarded Revert can undo,
   * the last first
   */
  revertible: number;
  /** Whether the dagboard changed by a Revert, which the change count takes off rather than adds */
  reverting: boolean;
  /** Whether the results are those of the unsaved changes, as the preview computed them */
  previewShown: boolean;
  isRootDagboard: boolean;
  isSubdagboard: boolean;
  hiddenNodeIds: number[];
  computeErrorMessage: string | null;
  computeStatus: 'not-computed' | 'computing' | 'computed';
  /** Whether the dagboard showed its snapshot's values as it opened */
  snapshotShown: boolean;
  /** When a run last gave a node its results, in ms since the epoch, or null before any has */
  resultsAt: number | null;
  /**
   * Whether the dagboard runs nothing, as a dagboard from outside the app doesn't until the user
   * trusts it: it shows its snapshot, its inputs are read-only, and it computes, refreshes
   * and saves nothing
   */
  locked: boolean;
  /**
   * The stored version the edits are based on: the dagboard's as it was read, or the one
   * the user kept their edits over. A save in place writes over that version only.
   */
  storedVersion: string | undefined;
} & DagboardActions;

export interface DagboardActions {
  setActiveTabId: (tabId: string) => void;
  resetDashboard: () => void;
  /**
   * Computes the dagboard with its unsaved changes, as edit mode ends with some: the
   * preview, which shows it as it will be saved.
   */
  previewChanges(): void;
  /**
   * Puts the dagboard back as it was saved, and computes it again if the preview had
   * computed the changes.
   */
  discardChanges(): void;
  /**
   * Puts the dagboard back as it was before its last change counted, as Ctrl/⌘+Z does in edit
   * mode, and computes it again if the preview had computed the changes
   */
  revertChange(): void;
  /** Keeps the dagboard's parts as they were before a change the count took, which Revert puts back */
  rememberChange(before: Partial<DagboardState>): void;
  /** Forgets the changes Revert could undo, once the dagboard is as it was saved */
  forgetChanges(): void;
  /**
   * Saves the dagboard as `dashboardId`, with the updates, such as its org and bucket. A save
   * that makes a new dagboard, under another name or in another place, as Save on a new one,
   * Duplicate and a rename do, refuses to replace one there with ALREADY_EXISTS, unless the user
   * chose to: `replace`.
   */
  saveDashboard: (
    dashboardId: string,
    dashboardUpdates: Partial<Dashboard>,
    options?: { replace?: boolean }
  ) => Promise<void>;
  /**
   * Keeps the edits over the stored version `version`, which changed elsewhere, so that
   * a save writes over it.
   */
  keepEditsOver(version: string | undefined): void;
  putInputWidgetBefore(widgetIdA: number, widgetIdB: number): void;
  putInputWidgetOnEnd(widgetId: number, location: InputWidgetLocation): void;
  updateInputWidgetValue(widgetId: number, value: NamedVariable[]): void;
  createNewTab(): string;
  deleteTab(tabId: string): void;
  updateTab: (tabId: string, tab: Partial<Tab>) => void;
  updatePanel: (panelId: string, panel: Partial<OutputPanel>) => void;
  createNewPanel: (tabId: string) => string;
  deletePanel: (panelId: string) => void;
  updateVizWidget: (
    vizWidgetId: number,
    vizWidget: Partial<VizWidgetNode>
  ) => void;
  moveVizWidgetPanel: (vizWidgetId: number, panelId: string) => void;
  /** Adds the node, a widget where the + that added it was, or else as before */
  createNewNode(node: NodeType, placement?: WidgetPlacement): number;
  /**
   * Changes the node. Where a function node's inputs or outputs change, as the out-of-sync fix
   * changes them, the wires and aliases of the slots it no longer has go, and so do the wires of
   * slots whose type changed so that they no longer match.
   */
  updateNode(nodeId: number, node: Partial<NodeType>): void;
  /**
   * Replaces the brick of each of the function nodes `nodeIds` with `node`'s, keeping their ids and
   * moving their wires and aliases as `mapping` says. Answers the wires and aliases that went.
   */
  replaceBrick(
    nodeIds: number[],
    node: FunctionNode,
    mapping: SlotMapping
  ): Replaced['dropped'];
  removeNode(nodeId: number): void;
  /** Adds the edge, unless it would close a cycle */
  addEdge(edge: Edge): void;
  removeEdge(edge: Edge): void;
  updateAlias(alias: string, nodeId: number, slotKey: string): boolean;
  forceDagRecompute(nodeId?: number): void;
  /**
   * A tick of an automatic refresh, the dagboard's or a brick's own: forceDagRecompute, unless a run
   * is in progress or waits for its turn. Then the tick is skipped, and the next one refreshes, so
   * that the ticks of a run longer than the interval don't queue runs that an input change would
   * wait behind. While the automatic refreshes are paused, a tick refreshes nothing.
   */
  refreshOnTick(nodeId?: number): void;
  /**
   * Computes the dagboard as it opens, outside the lock as before streaming. With a snapshot, the
   * values of its nodes in the DAG show at once, and the run replaces them with no loaders, as a
   * refresh does.
   */
  computeFirstValues(
    dag: DAGJson,
    outputFixtures: Record<string, ValueMapJson>,
    snapshot?: DagResultsJson | null
  ): Promise<void>;
  /**
   * Cancels the dagboard's runs in progress. The runs it has queued still set their input values
   * when their turn comes, but don't compute. Other dagboards' runs go on.
   */
  cancelRuns(): void;
  /** Shows a box's or a wire's run details in the side panel, or closes it with null */
  inspect(inspected: Inspected | null): void;
  setShowsEveryTab(showsEveryTab: boolean): void;
  setWiresEditable(wiresEditable: boolean): void;
  /** Pauses the automatic refreshes, or resumes them with false */
  setAutoRefreshPaused(autoRefreshPaused: boolean): void;
  /** Shows what the watch of a live dagboard is doing, or null once it ended */
  setLive(live: LiveStatus | null): void;
  /**
   * Reads the given nodes, or every node, that a compute left out of its answer, under the
   * compute lock: from the computation that ran them or, once it's gone, by computing them with
   * the widgets' current values. Resolves with the values and results then, and never rejects.
   */
  readNodes(
    nodeIds?: number[]
  ): Promise<Pick<DagboardState, 'valuesByNodeId' | 'resultsByNodeId'>>;
  /**
   * Resolves once the computes and reads queued so far are done and no widget shows its loader,
   * as a report waits for before it prints. A run that refreshes values already shown
   * doesn't hold it up.
   */
  whenIdle(): Promise<void>;
  updateDagboardSettings: (settings: DashboardSettings) => void;
}
