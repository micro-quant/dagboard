import { useReadOnlyScreen } from '../edit-mode/read-only-screen.ts';
import { useHasUnsavedChanges } from '../edit-mode/UnsavedChanges.tsx';
import { useIsToolbarShown } from './useIsToolbarShown.ts';

/**
 * Whether the toolbar is on the page: where it's shown, except on a phone's screen, where the
 * dagboard is only read and the header is the page's bar, unless edit mode or the unsaved changes
 * it left keep it. What the toolbar holds, such as the run's progress and its Cancel, shows
 * elsewhere when it isn't.
 */
export function useIsToolbarRendered(): boolean {
  const isShown = useIsToolbarShown();
  const readOnlyScreen = useReadOnlyScreen();
  const hasUnsavedChanges = useHasUnsavedChanges();
  return isShown && !(readOnlyScreen && !hasUnsavedChanges);
}
