import { useWindowEvent } from '@mantine/hooks';

/** A Mantine modal's stacking order, which it sets on the dialog's root. */
function zIndexOf(dialog: Element): number {
  const root = dialog.closest<HTMLElement>('[style*="--mb-z-index"]');
  return Number(root?.style.getPropertyValue('--mb-z-index')) || 0;
}

/**
 * Whether a modal dialog is in the page over a dialog at `zIndex`. It reads the dialogs from the
 * page, as the ones over it come from other parts of the app, such as `@mantine/modals`.
 */
export function dialogAbove(zIndex: number): boolean {
  return [...document.querySelectorAll('[aria-modal="true"]')].some(
    (dialog) => zIndexOf(dialog) > zIndex
  );
}

/**
 * Escape for a dialog at `zIndex` that others open over, which gives its modal `closeOnEscape`
 * false and takes this instead. Each open Mantine modal closes on Escape from its own window
 * listener, so with a confirmation open over it, one key would close both. This calls `close` only
 * while no dialog is over it, and checks the page as the key is pressed: a check kept in state
 * would lag a dialog that has just opened, so an Escape pressed at once would close both.
 */
export function useEscapeUnlessCovered(
  zIndex: number,
  opened: boolean,
  close: () => void
) {
  useWindowEvent(
    'keydown',
    (event) => {
      if (
        event.key === 'Escape' &&
        opened &&
        !event.isComposing &&
        (event.target as Element | null)?.getAttribute?.(
          'data-mantine-stop-propagation'
        ) !== 'true' &&
        !dialogAbove(zIndex)
      ) {
        close();
      }
    },
    { capture: true }
  );
}
