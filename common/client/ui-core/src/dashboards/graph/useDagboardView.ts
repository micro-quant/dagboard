import { useMediaQuery } from '@mantine/hooks';

import useLayoutStore, {
  SPLIT_OFFERED,
} from '../../core/hooks/useLayoutStore.ts';
import { useReadOnlyScreen } from '../edit-mode/read-only-screen.ts';
import { useIsToolbarShown } from '../toolbar/useIsToolbarShown.ts';

// The store's, which a dagboard's first run opens with
export { SPLIT_OFFERED };

/** What the dagboard's page shows: the dagboard, its graph, or both, split */
export type DagboardView = 'dagboard' | 'graph' | 'split';

/**
 * What the dagboard's page shows, where the toolbar shows: the dagboard while Graph is off, and
 * while it's on, the graph split with the dagboard, or alone once the split's control expands it,
 * as a phone in edit mode shows it. A phone's screen out of edit mode, where the dagboard is only
 * read, shows the dagboard alone. Elsewhere, as in studio, the dagboard, whose place edit mode's
 * Graph takes.
 */
export function useDagboardView(): DagboardView {
  const isToolbarShown = useIsToolbarShown();
  const readOnlyScreen = useReadOnlyScreen();
  const graphShown = useLayoutStore((state) => state.dashboardGraphShown);
  const split = useLayoutStore((state) => state.dashboardSplit);
  const splitOffered = useSplitOffered();
  if (!isToolbarShown || !graphShown || readOnlyScreen) {
    return 'dagboard';
  }
  return split && splitOffered ? 'split' : 'graph';
}

/**
 * Whether the graph is expanded from the split: it fills the page's area, with its minimap,
 * and the dagboard is out of sight. A phone, which has no split, shows the graph alone, unexpanded.
 */
export function useGraphExpanded(): boolean {
  const view = useDagboardView();
  const splitOffered = useSplitOffered();
  return view === 'graph' && splitOffered;
}

/** Whether the window has room for Split */
export function useSplitOffered(): boolean {
  return (
    useMediaQuery(SPLIT_OFFERED, true, { getInitialValueInEffect: false }) ??
    true
  );
}
