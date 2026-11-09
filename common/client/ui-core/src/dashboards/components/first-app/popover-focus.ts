/** The popover's buttons that can take the focus, in the page's order */
export const buttonsOf = (popover: HTMLElement | null): HTMLElement[] => [
  ...(popover?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []),
];

/**
 * The button that Tab, or Shift+Tab when `backwards`, goes to from the one `at`, of `count`, going
 * round: from none, at -1, Tab goes to the first and Shift+Tab to the last.
 */
export function tabTarget(at: number, count: number, backwards: boolean): number {
  if (backwards) return at <= 0 ? count - 1 : at - 1;
  return (at + 1) % count;
}

/**
 * Whether Tab, or Shift+Tab when `backwards`, from the button `at`, of `count`, leaves the
 * popover: from its last button forwards, or its first backwards. From none, at -1, it goes to one.
 */
export function leavesPopover(at: number, count: number, backwards: boolean): boolean {
  return at !== -1 && at === (backwards ? 0 : count - 1);
}

// What Tab stops on, in the page's order
const TABBABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Gives the focus to the control a popover points at: its anchor, or the first control in it, as
 * where the anchor is a part of the page, such as the editor's inputs. Whether it took it.
 */
export function focusAnchor(anchor: HTMLElement | null): boolean {
  if (!anchor) return false;
  anchor.focus();
  if (document.activeElement !== anchor) {
    anchor.querySelector<HTMLElement>(TABBABLE)?.focus();
  }
  return anchor.contains(document.activeElement);
}
