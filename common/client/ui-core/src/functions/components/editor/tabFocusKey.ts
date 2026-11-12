/**
 * The key that toggles whether Tab moves the focus out of the code editor or indents: Monaco's
 * own, Ctrl + M, which is Ctrl + Shift + M on a Mac, where ⌘ + M minimizes the window. It is a
 * module of its own so the Keyboard shortcuts page can name the key without loading the editor.
 */
export function tabFocusKey(
  userAgent: string = globalThis.navigator?.userAgent ?? ''
): string {
  return /Mac|iPhone|iPad/.test(userAgent) ? 'Ctrl + Shift + M' : 'Ctrl + M';
}

/**
 * The key that lists a code editor's keys, the one that opens a code editor's accessibility help
 * elsewhere. It is here, beside the other, for the Keyboard shortcuts page.
 */
export const KEYS_HELP_KEY = 'Alt + F1';

/** The key that turns a code editor's word wrap on or off, VS Code's, here beside the others. */
export const WRAP_KEY = 'Alt + Z';
