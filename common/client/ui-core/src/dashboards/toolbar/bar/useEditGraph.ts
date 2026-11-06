import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import {
  useDagboardView,
  useSplitOffered,
} from '../../graph/useDagboardView.ts';
import { switchSoon } from '../view-switch.ts';
import {
  editModeAfterEdit,
  editModeAfterGraph,
  graphViewOf,
  isGraphOnOf,
} from './toggles.ts';

/**
 * The toolbar's Edit and Graph, and the edit strip's, which `isShown` says whether the toolbar
 * shows: whether each is on, and their presses, which paint first, and whose switch follows.
 */
export function useEditGraph(isShown: boolean) {
  // ** global state ** //
  const editMode = useLayoutStore((state) => state.dashboardEditMode);
  const graphShown = useLayoutStore((state) => state.dashboardGraphShown);
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );
  const setDashboardGraphShown = useLayoutStore(
    (state) => state.setDashboardGraphShown
  );
  const keepDashboardGraphShown = useLayoutStore(
    (state) => state.keepDashboardGraphShown
  );
  const split = useLayoutStore((state) => state.dashboardSplit);
  const view = useDagboardView();
  const splitOffered = useSplitOffered();

  // ** local vars ** //
  const isEditing = editMode !== undefined;
  const isGraphOn = isGraphOnOf(editMode, graphShown);
  const graphView = graphViewOf(isGraphOn, split, splitOffered);

  // ** handlers ** //
  const toggleEdit = () => {
    setDashboardEditMode(editModeAfterEdit(isEditing, graphShown));
  };
  const toggleGraph = () => {
    // The viewer's choice, which each dagboard opens with
    if (isShown) {
      keepDashboardGraphShown(!isGraphOn);
    }
    if (isEditing) {
      setDashboardEditMode(editModeAfterGraph(isGraphOn));
    } else {
      setDashboardGraphShown(!graphShown);
    }
  };
  const pressEdit = () =>
    switchSoon(
      { button: 'edit', editing: !isEditing, graphOn: isGraphOn, view },
      toggleEdit
    );
  // Without the toolbar, as in studio, edit mode's Graph takes the dagboard's place
  const pressGraph = () =>
    switchSoon(
      {
        button: 'graph',
        editing: isEditing,
        graphOn: !isGraphOn,
        view: isShown ? graphView : view,
      },
      toggleGraph
    );

  return { isEditing, isGraphOn, pressEdit, pressGraph };
}
