import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { useEditOffered } from './edit-offered.ts';

/**
 * Whether the dagboard is only read here: on a phone's screen, out of edit mode. There the page
 * has no toolbar, no Graph, no graph and no Share, as it has no Edit, and its inputs still
 * recompute it, which is reading it, not changing it. Edit mode that was already on when the window
 * narrowed keeps all of them until it's turned off.
 */
export function useReadOnlyScreen(): boolean {
  const editOffered = useEditOffered();
  const editing = useLayoutStore(
    (state) => state.dashboardEditMode !== undefined
  );
  return !editOffered && !editing;
}
