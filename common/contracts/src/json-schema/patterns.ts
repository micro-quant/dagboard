// The pattern keyword's regular expressions, compiled once each.

const patterns = new Map<string, RegExp | null>();

/** A pattern keyword's expression, compiled with the u flag as JSON Schema's are, or null if it can't be. */
export function compile(pattern: string): RegExp | null {
  if (!patterns.has(pattern)) {
    try {
      patterns.set(pattern, new RegExp(pattern, 'u'));
    } catch {
      patterns.set(pattern, null);
    }
  }
  return patterns.get(pattern) ?? null;
}
