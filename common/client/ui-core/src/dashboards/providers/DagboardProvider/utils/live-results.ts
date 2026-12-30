import type { DagboardRef } from '@microquant/api-core';
import type { NodeResultsJson } from '@microquant/contracts/shared/dag';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';

/** The input values a live dagboard computes with, by node id, as a compute request gives them. */
export type LiveInputs = Record<string, ValueMapJson>;

/**
 * What a watch of a live dagboard is doing:
 * - `live`: its results come as its sources change;
 * - `paused`: it computes nothing for now, such as while a source is down, and the message says why;
 * - `stopped`: it ended for good, such as when the viewer lost access to the dagboard, and the
 *   message says why. The view goes on with its last results.
 */
export type LiveState = 'live' | 'paused' | 'stopped';

/** One update of a watch: a node's latest results, or the watch's state. */
export type LiveUpdate =
  | { result: NodeResultsJson }
  | { state: LiveState; message?: string };

/** A watch of a live dagboard, from `LiveResults.watch`. */
export interface LiveWatch {
  /**
   * The watch's updates, until it stops or its signal aborts. The edition reconnects by itself
   * when its connection drops, so the stream ends only when the watch does, and an error it throws
   * stops the watch.
   */
  updates: AsyncIterable<LiveUpdate>;
  /** Gives the watch the viewer's new input values, which its next results compute with. */
  setInputs(inputs: LiveInputs): Promise<void>;
}

/**
 * Live dagboards, for an edition whose server feeds a saved dagboard's inputs from outside
 * sources, computes it again as they change, and pushes each node's new results. The dagboard
 * view watches a dagboard through it while it shows the saved dagboard in view mode, and shows
 * each pushed result as it shows a compute's. Without it, no dagboard is live.
 */
export interface LiveResults {
  /**
   * The ids of the saved dagboard's nodes that its live sources feed, such as its inputs, when the
   * user may watch it: none when it isn't live. Resolves none rather than rejecting when it can't
   * tell, so that the view goes on as for any dagboard.
   */
  liveNodes(
    dagboard: DagboardRef,
    signal?: AbortSignal
  ): Promise<readonly number[]>;
  /**
   * Watches the saved dagboard with the viewer's inputs until the signal aborts. `version` is the
   * stored dagboard's version the view shows, when it knows it.
   */
  watch(
    dagboard: DagboardRef,
    request: { inputs: LiveInputs; version?: string },
    signal: AbortSignal
  ): LiveWatch;
  /**
   * Calls `onChange` each time the saved dagboard's live sources change, such as when the edition
   * saves them, until the returned function is called. The view then watches the dagboard again
   * with its new sources, so it goes live without a reload. An edition whose sources change
   * nowhere else leaves it out.
   */
  onSourcesChange?(dagboard: DagboardRef, onChange: () => void): () => void;
}

/**
 * The watch's state as the view shows it: what it's doing, why, when it says, and the nodes its
 * sources feed, whose values the viewer can't change while it's live.
 */
export interface LiveStatus {
  state: LiveState;
  message?: string;
  nodes: readonly number[];
}
