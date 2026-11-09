import {
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type RefObject,
} from 'react';
import { Paper } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../../hooks/useBusyFocus.ts';

/**
 * The panel a review shows in: an alert dialog, which takes the focus as it appears, as from Sync
 * now or Review sync, so that a screen reader reads it, and as Settings opens on it. It doesn't
 * take the focus from a field the user is typing in. As it goes, as after Cancel or once Continue's
 * sync is done, the button pressed goes with it, so the focus moves to `leaveTo`, the folder's
 * lines that say what happened, unless it's already somewhere else on the page. While `busy`, its
 * buttons are disabled, which takes the focus from the one pressed in Chrome, so where the review
 * stays, as after a sync that failed, that button takes it back.
 */
export function ReviewPanel({
  leaveTo,
  busy = false,
  children,
}: {
  leaveTo?: RefObject<HTMLElement | null>;
  busy?: boolean;
  children: ReactNode;
}) {
  const panel = useBusyFocus<HTMLDivElement>(busy);

  useEffect(() => {
    if (!isTyping(document.activeElement)) {
      panel.current?.focus({ preventScroll: true });
    }
  }, []);

  // Before React removes the panel, while what had the focus in it still has it
  useLayoutEffect(() => {
    const node = panel.current;
    return () => {
      const active = document.activeElement;
      const lost =
        active === null || active === document.body || node?.contains(active);
      if (lost) leaveTo?.current?.focus({ preventScroll: true });
    };
  }, [leaveTo]);

  return (
    <Paper
      ref={panel}
      withBorder
      p="sm"
      maw={480}
      role="alertdialog"
      aria-label={t('Sync review')}
      tabIndex={-1}
      // Where the dialog that shows it opens, Mantine's focus trap focuses it too
      data-autofocus
      data-testid="storage-sync-review"
    >
      {children}
    </Paper>
  );
}

function isTyping(element: Element | null): boolean {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    (element instanceof HTMLInputElement &&
      !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(element.type))
  );
}
