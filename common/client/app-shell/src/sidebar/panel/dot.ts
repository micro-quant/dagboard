// The colour of a dagboard's dot, which it gets from its name, so that it keeps the same one.

/** The dots' colours: the canvas's teal, amber and blue. */
export const DOT_COLORS = ['#2F8F94', '#D9822B', '#5D7CC4'];

/**
 * The dot's colour for a dagboard's name, from a hash of its characters: always one of DOT_COLORS,
 * though the index's type allows none.
 */
export function dotColor(name: string): string | undefined {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return DOT_COLORS[hash % DOT_COLORS.length];
}
