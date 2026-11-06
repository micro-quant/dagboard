import type { DashboardEditMode } from '@microquant/model/dashboards/types/DashboardEditMode';

import type { DagboardView } from '../../graph/useDagboardView.ts';

/** Whether Graph is on: in edit mode, it's edit mode's Graph. */
export function isGraphOnOf(
  editMode: DashboardEditMode | undefined,
  graphShown: boolean
): boolean {
  return editMode !== undefined ? editMode === 'graph' : graphShown;
}

/**
 * The edit mode a press of Edit sets: off while it's on, else on in the graph while the graph
 * shows, or in the layout. Off, the dagboard shows its changes as they will be saved, until Save
 * or Discard.
 */
export function editModeAfterEdit(
  isEditing: boolean,
  graphShown: boolean
): DashboardEditMode | undefined {
  return isEditing ? undefined : graphShown ? 'graph' : 'layout';
}

/** The edit mode a press of Graph sets while Edit is on: the layout while Graph is on, else the graph. */
export function editModeAfterGraph(isGraphOn: boolean): DashboardEditMode {
  return isGraphOn ? 'layout' : 'graph';
}

/**
 * The view a press of the toolbar's Graph opens: the dagboard alone while Graph is on, else the
 * graph as it was closed, split or expanded, or on a phone, which offers no split, the graph alone.
 */
export function graphViewOf(
  isGraphOn: boolean,
  split: boolean,
  splitOffered: boolean
): DagboardView {
  return isGraphOn ? 'dagboard' : split && splitOffered ? 'split' : 'graph';
}
