/** Where the unsaved changes show their buttons only, and Edit and Graph their icons only, as on a phone */
export const NARROW = '(max-width: 48em)';
/**
 * Where what comes after Share goes into ⋯: the toolbar's own width, which a panel docked beside
 * it narrows as well as the window, or the screen's until it's measured
 */
export const COMPACT_WIDTH = 600;
export const COMPACT = '(max-width: 37.5em)';

/**
 * Whether the toolbar is compact: under `COMPACT_WIDTH` once its width is measured, else as the
 * screen's media query says.
 */
export function isCompact(width: number, compactScreen: boolean): boolean {
  return width > 0 ? width < COMPACT_WIDTH : compactScreen;
}
