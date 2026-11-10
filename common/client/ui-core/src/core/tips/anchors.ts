// The tips' anchors: the controls they point at, by their `data-tour`.
import type { Tip } from './tip-sets.ts';

/** Mantine's dialogs, which the brick picker and the editors open in */
export const DIALOG = '.mantine-Modal-content';

/**
 * The attribute of a popover that's a dialog only beside the page, a tip, the first-app
 * tutorial's card or the folder's access card: it takes no focus, and the page's keys, Escape
 * included, still work while it shows.
 */
export const BESIDE_THE_PAGE = 'data-beside-the-page';

/** Whether a dialog is open, whose overlay takes the clicks off the page. */
export function dialogOpen(): boolean {
  return document.querySelector(DIALOG) !== null;
}

/**
 * The first element with `data-tour` `anchor` that's on screen, or null: with `onTop`, in the
 * dialog on top only, while a dialog is open, as a dialog's tip's anchor is.
 */
export function findAnchor(anchor: string, onTop = false): HTMLElement | null {
  const selector = `[data-tour="${anchor.replace(/["\\]/g, '\\$&')}"]`;
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (isShown(element) && (!onTop || inDialogOnTop(element))) return element;
  }
  return null;
}

/**
 * Whether the tip can show: its anchor is on screen, and no control that replaces it is. With
 * `onTop`, its anchor is in the dialog on top too.
 */
export function canShow({ anchor, replacedBy }: Tip, onTop = false): boolean {
  return (
    findAnchor(anchor, onTop) !== null &&
    (replacedBy === undefined || findAnchor(replacedBy) === null)
  );
}

// In the dialog on top, the last Mantine renders, or on the page while no dialog is open
function inDialogOnTop(element: HTMLElement): boolean {
  const dialogs = document.querySelectorAll(DIALOG);
  return dialogs.length === 0 || dialogs[dialogs.length - 1]!.contains(element);
}

/**
 * Shown, as the browser says, else as the styles of the element and its ancestors say, where the
 * browser can't say, as jsdom can't
 */
export function isShown(element: HTMLElement): boolean {
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ visibilityProperty: true });
  }
  for (let e: Element | null = element; e; e = e.parentElement) {
    const { display, visibility } = getComputedStyle(e);
    if (display === 'none' || visibility === 'hidden') return false;
  }
  return true;
}

/**
 * Puts `value` in the text field that `control` is or holds, as typing it would, so that its own
 * handlers see it: the first-app tutorial's Fill in, which neither saves nor picks. False
 * where there's no field.
 */
export function fillField(control: HTMLElement | null, value: string): boolean {
  const field =
    control instanceof HTMLInputElement
      ? control
      : control?.querySelector<HTMLInputElement>('input:not([type="hidden"])');
  if (!field) return false;
  // The prototype's setter, past React's own, so that the input event carries the change
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}
