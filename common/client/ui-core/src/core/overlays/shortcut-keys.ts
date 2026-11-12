/**
 * A keyboard shortcut's keys as this computer names them, for the Keyboard shortcuts page's key
 * caps. Shortcuts are written once, with ⌘ for the key that is Command on a Mac and Ctrl elsewhere,
 * and Alt for the one a Mac calls Option, as the app's own keys take them.
 */

/** Whether the browser runs on a Mac, an iPhone or an iPad, whose keyboards have ⌘ and Option. */
export function isMac(userAgent: string = globalThis.navigator?.userAgent ?? ''): boolean {
  return /Mac|iPhone|iPad/.test(userAgent);
}

/** Each key of `shortcut`, such as `⌘ + S`, as this computer names it: ["⌘", "S"] on a Mac, ["Ctrl", "S"] elsewhere. */
export function shortcutKeys(shortcut: string, userAgent?: string): string[] {
  const mac = isMac(userAgent);
  return shortcut
    .split(' + ')
    .map((key) => key.trim())
    .filter((key) => key !== '')
    .map((key) => (key === '⌘' && !mac ? 'Ctrl' : key === 'Alt' && mac ? 'Option' : key));
}
