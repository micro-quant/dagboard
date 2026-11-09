// The shapes of the first-app tutorial: what its steps read, and its steps and their hints.
import type {
  Edge,
  ErrorOrNamedVariableWithValues,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';

/** What the steps read: the dagboard, and what the page and the tutorial know around it. */
export interface FirstAppState {
  nodesById: Record<number, NodeType>;
  edges: Edge[];
  valuesByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  /** The type of the new node whose editor is open, such as a brick picked but not saved yet */
  editing?: NodeType['type'];
  /** Whether Edit is on, while the dagboard computes nothing */
  editMode: boolean;
  /** Whether the dagboard computed again for other inputs since the try step showed */
  tried: boolean;
  /** Whether the dagboard is saved, with no change since */
  saved: boolean;
}

export type FirstAppStepId =
  | 'input'
  | 'brick'
  | 'wire'
  | 'compute'
  | 'chart'
  | 'try'
  | 'save';

export interface FirstAppHint {
  /** The `data-tour` of the control it points at */
  anchor: string;
  /** At most two sentences */
  text: string;
  /** Whether it applies now: without it, whenever its anchor is on screen */
  when?: (state: FirstAppState) => boolean;
  /**
   * What the option to pick in the list that its control opens has in its name, such as a brick's
   * path, which the list's options carry with their node's number
   */
  option?: string;
  /**
   * The exact value it asks for, which the tooltip shows with Fill in, to put it in its control's
   * field without typing it
   */
  fill?: string;
}

export interface FirstAppStep {
  id: FirstAppStepId;
  title: string;
  hints: FirstAppHint[];
  done: (state: FirstAppState) => boolean;
}
