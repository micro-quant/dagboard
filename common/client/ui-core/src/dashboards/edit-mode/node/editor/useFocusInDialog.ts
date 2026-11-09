import { useEffect, type RefObject } from 'react';

// What a keyboard can reach, as Mantine's focus trap counts it for its first focus
const TABBABLE = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Moves the focus into the dialog that holds `ref`, as the dialog does when it opens, if the
 * focus is outside it once its content shows.
 *
 * The app's dialogs are one Mantine modal whose content changes: a picker that opens a brick's
 * editor leaves the modal open with the editor in place of the picker. The modal moves the focus in
 * only as it opens, so the editor would keep none, the picked card having gone with the picker,
 * and a screen reader would say nothing of it.
 */
export function useFocusInDialog(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    // After the modal's own first focus, which runs on the next tick as it opens
    const timer = setTimeout(() => {
      const dialog = ref.current?.closest<HTMLElement>('[role="dialog"]');
      if (!dialog || dialog.contains(document.activeElement)) return;
      const first =
        dialog.querySelector<HTMLElement>('[data-autofocus]') ??
        dialog.querySelector<HTMLElement>(TABBABLE);
      first?.focus();
    });
    return () => clearTimeout(timer);
  }, [ref]);
}
