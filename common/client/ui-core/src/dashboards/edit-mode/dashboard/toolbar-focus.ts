import { refocusIfLost } from '../../../core/utils/menu-focus.ts';

const toolbarButton = (tourId: string) =>
  document.querySelector<HTMLElement>(`[data-tour="${tourId}"]`);

/**
 * Keeps the focus in the toolbar as a save or a discard puts away the dagboard's changes. The
 * control that had it, the unsaved changes' Save or Discard, which a dialog gives the focus back
 * to, goes with them, so the focus would fall to the page, where a screen reader loses its place
 * and the next Tab starts again from the top. It goes to Edit, where the user goes on from, or
 * to More where the toolbar has no Edit. Nothing moves while the focus is somewhere else. It gives
 * the function that stops the check, for the component that owns it.
 */
export function keepFocusInToolbar(): () => void {
  return refocusIfLost(() => [
    toolbarButton('dagboard-toolbar-edit'),
    toolbarButton('dagboard-toolbar-more'),
  ]);
}
