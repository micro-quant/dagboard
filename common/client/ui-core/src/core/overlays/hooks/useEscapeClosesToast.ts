import { useEffect } from 'react';
import { notifications, notificationsStore } from '@mantine/notifications';

import { OVER_THE_PAGE } from '../../../dashboards/toolbar/useFullView.ts';

/**
 * The newest toast that the user may close, which Escape closes: the last one shown that has a
 * close button.
 */
export function closableToast(): string | undefined {
  const shown = notificationsStore.getState().notifications;
  return shown.filter(({ withCloseButton }) => withCloseButton !== false).at(-1)?.id;
}

/**
 * Escape closes the newest toast that has a close button, before anything under it. An error's
 * toast stays until it's closed, and at the window's bottom edge it can cover what has the focus,
 * such as a phone's tip sheet or the page's last control: Escape then shows it again without
 * moving the focus. A dialog, a menu or a list open over the page takes its own Escape first, as
 * it would without the toast. The Escape that closes a toast does nothing else: it doesn't close a
 * tip under it, nor leave the full view, nor clear a search.
 */
export function useEscapeClosesToast() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
        return;
      }
      if (document.querySelector(OVER_THE_PAGE) !== null) {
        return;
      }
      const id = closableToast();
      if (id === undefined) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      notifications.hide(id);
    };
    // In the capture phase, so that it comes before the page's and the tips' own Escape
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
