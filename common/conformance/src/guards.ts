// Readers of values whose shape isn't known yet, such as parsed JSON, a target's answers and
// caught errors, which every part of the runner reads the same way.

/** Whether `x` is a plain object, as a parsed JSON object is: not null, and not an array. */
export const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

/** A caught value's message: an Error's own message, or anything else as a string. */
export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
