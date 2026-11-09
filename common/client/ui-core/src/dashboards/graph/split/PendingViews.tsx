import { Box } from '@mantine/core';

import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import EditSkeleton from '../../edit-mode/EditSkeleton.tsx';
import { useIsToolbarShown } from '../../toolbar/useIsToolbarShown.ts';
import { useViewSwitch } from '../../toolbar/view-switch.ts';
import GraphSkeleton from '../GraphSkeleton.tsx';
import { useDagboardView } from '../useDagboardView.ts';

/**
 * The graph's placeholder where a pending press of the toolbar shows it: at the top, as the
 * split's or the whole page, until its switch is made
 */
export function PendingGraph({ size }: { size: number }) {
  // ** global state ** //
  const pending = useViewSwitch((s) => s.pending);
  const view = useDagboardView();
  const fullView = useLayoutStore((state) => state.dashboardFullView);

  if (!pending || pending.view === 'dagboard' || view !== 'dagboard') {
    return null;
  }
  return (
    <Box
      pos="absolute"
      top={0}
      left={0}
      right={0}
      h={pending.view === 'split' ? `${size}%` : '100%'}
      className="display-none-during-browser-print"
      style={{ zIndex: 1 }}
    >
      <GraphSkeleton compact={!pending.editing && !fullView} />
    </Box>
  );
}

/**
 * Over the dagboard, what a pending press of Edit or Graph brings there: edit mode's
 * placeholder as Edit turns on, and where there's no toolbar, the graph's as edit mode's Graph
 * takes the dagboard's place
 */
export function PendingOverDagboard() {
  // ** global state ** //
  const pending = useViewSwitch((s) => s.pending);
  const editMode = useLayoutStore((state) => state.dashboardEditMode);
  const graphIsBand = useIsToolbarShown();

  if (!pending) {
    return null;
  }
  if (
    !graphIsBand &&
    pending.editing &&
    pending.graphOn &&
    editMode !== 'graph'
  ) {
    return <GraphSkeleton />;
  }
  if (pending.editing && editMode === undefined) {
    return <EditSkeleton />;
  }
  return null;
}
